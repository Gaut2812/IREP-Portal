"""The practice cloud of a Cloud lab: Moto, with a memory and with permissions that count. Runs in the student's machine.

Moto alone forgets everything when it ends, and lets every key do everything. This program starts the same server and adds:
  - state: every change is saved in the project (.irep/cloud) and loaded at the next start
  - permissions: a request signed with the access key of an IAM user (or an assumed role) is checked against its policies.
    The lab's own key "irep-local" is the owner of this sandbox and may do everything
  - port 8334: the S3 server of the lab for IAM users, with the same policies. The owner uses port 8333 directly
"""
import gzip
import hmac
import http.client
import io
import json
import os
import pickle
import signal
import threading
import time
import traceback
import urllib.parse
from pathlib import Path
from xml.sax.saxutils import escape

os.environ.setdefault("MOTO_PORT", "5000")
import moto  # noqa: E402
from botocore.auth import S3SigV4Auth  # noqa: E402
from botocore.awsrequest import AWSRequest  # noqa: E402
from botocore.credentials import Credentials  # noqa: E402
from moto import settings  # noqa: E402
from moto.backends import get_backend  # noqa: E402
from moto.core.authorization import ActionAuthenticatorMixin  # noqa: E402
from moto.core.base_backend import BackendDict  # noqa: E402
from moto.iam.access_control import CreateAccessKeyFailure, IAMPolicy, PermissionResult, create_access_key  # noqa: E402
from moto.moto_server.werkzeug_app import DomainDispatcherApplication, create_backend_app  # noqa: E402
from werkzeug.serving import WSGIRequestHandler, make_server  # noqa: E402

FOLDER = Path(os.environ.get("CLOUD_STATE", "/workspace/.irep/cloud"))
ACCOUNT = "123456789012"
OWNER = ("irep-local", "irep-local-secret")
READS = ("Describe", "List", "Get", "Head", "Query", "Scan", "BatchGet", "Lookup", "Search", "Simulate")
dirty, changed, saving = set(), threading.Event(), threading.Lock()


# --- State ------------------------------------------------------------------------------------------------------------
def save(services=None):
    """One file per service, replaced in one step. A power cut leaves the old file or the new one, never a half."""
    with saving:
        FOLDER.mkdir(parents=True, exist_ok=True)
        for backend in list(BackendDict._instances):
            name = backend.service_name
            if services is not None and name not in services:
                continue
            for attempt in range(5):
                try:
                    data = pickle.dumps(dict(moto=moto.__version__, backends={account: dict(regions) for account, regions in list(backend.items())}))
                    break
                except RuntimeError:  # Another request changed it in the meantime.
                    time.sleep(0.1)
            else:
                raise RuntimeError(f"{name} could not be saved")
            temp = FOLDER / f"{name}.new"
            with open(temp, "wb") as file:
                file.write(gzip.compress(data, 1))
                file.flush()
                os.fsync(file.fileno())
            temp.replace(FOLDER / f"{name}.state")


def load():
    for file in sorted(FOLDER.glob("*.state")):
        try:
            saved = pickle.loads(gzip.decompress(file.read_bytes()))
            if saved["moto"] != moto.__version__:
                print(f"{file.name} is from Moto {saved['moto']}, this is {moto.__version__}. Trying it.")
            backends = get_backend(file.stem)
            for account, regions in saved["backends"].items():
                own = backends[account]
                for region, backend in regions.items():
                    dict.__setitem__(own, region, backend)
            print("Restored", file.stem)
        except Exception:
            # An unreadable part must not take the other services with it. The file is kept for a look.
            traceback.print_exc()
            file.replace(file.with_suffix(".unreadable"))


def keeper():
    while True:
        changed.wait()
        time.sleep(0.7)  # Several commands in a row are saved together.
        changed.clear()
        services = set(dirty)
        dirty.difference_update(services)
        try:
            save(services)
        except Exception:
            traceback.print_exc()
            dirty.update(services)
            time.sleep(2)
            changed.set()


def action_of(environ, body):
    target = environ.get("HTTP_X_AMZ_TARGET", "")
    if target:
        return target.rpartition(".")[2]
    if body.startswith(b"Action=") or b"&Action=" in body:
        return urllib.parse.parse_qs(body.decode("utf8", "replace")).get("Action", [""])[0]
    return "Get" if environ["REQUEST_METHOD"] in ("GET", "HEAD") else "Change"


# --- Permissions ------------------------------------------------------------------------------------------------------
def key_of(authorization):
    return authorization.partition("Credential=")[2].partition("/")[0]


def personal(key):
    """Keys that Moto gives to users and roles. Any other key stands for the owner of this sandbox, as before."""
    return key != OWNER[0] and key[:4] in ("AKIA", "ASIA")


original = ActionAuthenticatorMixin._authenticate_and_authorize_action


def authorize(self, iam_request_cls, resource="*"):
    if personal(key_of(self.headers.get("Authorization", ""))):
        original(self, iam_request_cls, resource)


ActionAuthenticatorMixin._authenticate_and_authorize_action = authorize
settings.INITIAL_NO_AUTH_ACTION_COUNT = 0  # Moto's own switch: check from the first request on.


def decide(policies, action, resource):
    """An explicit Deny wins. Without a matching Allow the answer is no."""
    answers = [IAMPolicy(p).is_action_permitted(action, resource) for p in policies]
    if PermissionResult.DENIED in answers:
        return False, "An explicit Deny in a policy forbids it."
    if PermissionResult.PERMITTED in answers:
        return True, "A policy allows it."
    return False, "No policy allows it."


def simulate(query):
    """The console asks what a user may do. The same rules as for a real request."""
    user, action, resource = (query.get(k, [""])[0] for k in ("user", "action", "resource"))
    iam = get_backend("iam")[ACCOUNT]["aws"]
    policies = [iam.get_user_policy(user, n) for n in iam.list_user_policies(user)] + list(iam.list_attached_user_policies(user))
    for group in iam.get_groups_for_user(user):
        policies += [iam.get_group_policy(group.name, n) for n in iam.list_group_policies(group.name)] + list(iam.list_attached_group_policies(group.name))
    allowed, why = decide(policies, action, resource or "*")
    return dict(user=user, action=action, resource=resource or "*", allowed=allowed, reason=why)


# --- Port 5000: Moto --------------------------------------------------------------------------------------------------
class Cloud:
    def __init__(self):
        self.moto = DomainDispatcherApplication(create_backend_app)

    def __call__(self, environ, start):
        if environ["PATH_INFO"] == "/irep/simulate":
            try:
                status, answer = "200 OK", simulate(urllib.parse.parse_qs(environ["QUERY_STRING"]))
            except Exception as exc:
                status, answer = "400 Bad Request", dict(error=getattr(exc, "message", None) or str(exc))
            start(status, [("Content-Type", "application/json")])
            return [json.dumps(answer).encode()]
        size = int(environ.get("CONTENT_LENGTH") or 0)
        body = environ["wsgi.input"].read(size) if size else b""
        environ["wsgi.input"] = io.BytesIO(body)
        seen = []

        def note(status, headers, *rest):
            seen.append(status)
            return start(status, headers, *rest)

        answer = self.moto(environ, note)
        scope = environ.get("HTTP_AUTHORIZATION", "").partition("Credential=")[2].split(",")[0].split("/")
        if seen and seen[0] < "4" and not action_of(environ, body).startswith(READS):
            # The service that was asked, and those that Moto changes along with it.
            dirty.update({scope[3].replace("elasticloadbalancing", "elbv2") if len(scope) > 3 else "ec2", "ec2", "sts"} | set(live() if len(scope) <= 3 else ()))
            if len(scope) > 3 and scope[3] not in KNOWN:
                dirty.update(live())
            changed.set()
        return answer


KNOWN = {"ec2", "iam", "rds", "sts", "dynamodb", "sqs", "sns", "lambda", "logs", "ssm", "secretsmanager"}


def live():
    return [b.service_name for b in BackendDict._instances]


# --- Port 8334: S3 for IAM users --------------------------------------------------------------------------------------
def s3_actions(method, bucket, name, query, headers):
    """What a request to S3 needs, as in the IAM documentation: a list of (action, resource)."""
    where, thing = f"arn:aws:s3:::{bucket}", f"arn:aws:s3:::{bucket}/{name}"
    read = method in ("GET", "HEAD")
    if not bucket:
        return [("s3:ListAllMyBuckets", "*")]
    if not name:
        for part, action in dict(policy="BucketPolicy", versioning="BucketVersioning", tagging="BucketTagging", acl="BucketAcl", cors="BucketCORS",
                                 lifecycle="LifecycleConfiguration", encryption="EncryptionConfiguration", website="BucketWebsite").items():
            if part in query:
                return [("s3:" + ("Get" if read else "Delete" if method == "DELETE" and part in ("policy", "website") else "Put") + action, where)]
        if "delete" in query:
            return [("s3:DeleteObject", where + "/*")]
        if read:
            return [("s3:GetBucketLocation" if "location" in query else "s3:ListBucketMultipartUploads" if "uploads" in query else "s3:ListBucket", where)]
        return [("s3:DeleteBucket" if method == "DELETE" else "s3:CreateBucket", where)]
    if read:
        return [("s3:GetObjectTagging" if "tagging" in query else "s3:GetObjectAcl" if "acl" in query else "s3:GetObject", thing)]
    if method == "DELETE":
        return [("s3:AbortMultipartUpload" if "uploadId" in query else "s3:DeleteObject", thing)]
    source = headers.get("X-Amz-Copy-Source")
    copied = [("s3:GetObject", "arn:aws:s3:::" + urllib.parse.unquote(source).lstrip("/").split("?")[0])] if source else []
    return [("s3:PutObjectTagging" if "tagging" in query else "s3:PutObjectAcl" if "acl" in query else "s3:PutObject", thing), *copied]


def refusal(environ, start, status, code, message):
    left = int(environ.get("CONTENT_LENGTH") or 0)
    while left and (part := environ["wsgi.input"].read(min(left, 1 << 20))):  # The connection is used again after this answer.
        left -= len(part)
    body = f'<?xml version="1.0" encoding="UTF-8"?><Error><Code>{code}</Code><Message>{escape(message)}</Message></Error>'.encode()
    start(status, [("Content-Type", "application/xml"), ("Content-Length", str(len(body)))])
    return [body]


def signature(credentials, region, method, url, headers):
    request = AWSRequest(method=method, url=url, headers=headers)
    request.context["timestamp"] = headers.get("X-Amz-Date", "")
    auth = S3SigV4Auth(credentials, "s3", region)
    return auth, request


def storage(environ, start):
    headers = {k[5:].replace("_", "-").title(): v for k, v in environ.items() if k.startswith("HTTP_")}
    for name in ("CONTENT_TYPE", "CONTENT_LENGTH"):
        if environ.get(name):
            headers[name.replace("_", "-").title()] = environ[name]
    authorization, method = headers.get("Authorization", ""), environ["REQUEST_METHOD"]
    raw = environ.get("REQUEST_URI") or environ["RAW_URI"]
    path, _, text = raw.partition("?")
    query = dict(urllib.parse.parse_qsl(text, keep_blank_values=True))
    scope = authorization.partition("Credential=")[2].split(",")[0].split("/")
    if len(scope) < 5 or not personal(scope[0]):
        return refusal(environ, start, "403 Forbidden", "InvalidAccessKeyId", "Port 8334 is for IAM users. Sign the request with the access key of a user.")
    try:
        who = create_access_key(account_id=ACCOUNT, partition="aws", access_key_id=scope[0], headers=headers)
    except CreateAccessKeyFailure:
        return refusal(environ, start, "403 Forbidden", "InvalidAccessKeyId", "The AWS Access Key Id you provided does not exist in our records.")
    signed = authorization.partition("SignedHeaders=")[2].split(",")[0].split(";")
    url = f"http://{headers['Host']}{raw}"
    auth, request = signature(who.create_credentials(), scope[2], method, url, {k: v for k, v in headers.items() if k.lower() in signed})
    expected = auth.signature(auth.string_to_sign(request, auth.canonical_request(request)), request)
    if not hmac.compare_digest(expected, authorization.partition("Signature=")[2].strip()):
        return refusal(environ, start, "403 Forbidden", "SignatureDoesNotMatch", "The request signature we calculated does not match the signature you provided.")
    bucket, _, name = urllib.parse.unquote(path).lstrip("/").partition("/")
    for action, resource in s3_actions(method, bucket, name, query, headers):
        allowed, why = decide(who.collect_policies(), action, resource)
        if not allowed:
            return refusal(environ, start, "403 Forbidden", "AccessDenied", f"User: {who.arn} is not authorized to perform: {action} on resource: {resource}. {why}")
    # Allowed: the same request once more, signed by the owner.
    sent = {k: v for k, v in headers.items() if k not in ("Authorization", "Host", "Connection", "X-Amz-Security-Token", "Accept-Encoding", "Expect", "X-Amz-Date")}
    again = AWSRequest(method=method, url=f"http://127.0.0.1:8333{raw}", headers=sent)
    if headers.get("X-Amz-Content-Sha256", "").startswith("STREAMING-AWS4"):
        return refusal(environ, start, "501 Not Implemented", "NotImplemented", "Signed chunks are not supported on this port.")
    signer = S3SigV4Auth(Credentials(*OWNER), "s3", scope[2])
    signer.payload = lambda _: headers.get("X-Amz-Content-Sha256", "UNSIGNED-PAYLOAD")
    signer.add_auth(again)
    up = http.client.HTTPConnection("127.0.0.1", 8333, timeout=120)
    size = int(environ.get("CONTENT_LENGTH") or 0)

    def body():
        left = size
        while left and (part := environ["wsgi.input"].read(min(left, 1 << 20))):
            left -= len(part)
            yield part

    up.putrequest(method, raw, skip_host=True, skip_accept_encoding=True)
    up.putheader("Host", "127.0.0.1:8333")
    for k, v in again.headers.items():
        if k.lower() != "host":
            up.putheader(k, v)
    up.endheaders()
    for part in body():
        up.send(part)
    answer = up.getresponse()
    start(f"{answer.status} {answer.reason}", [(k, v) for k, v in answer.getheaders() if k.lower() not in ("connection", "transfer-encoding", "date", "server")])
    return iter(lambda: answer.read(1 << 20), b"")


class Quiet(WSGIRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_request(self, code="-", size="-"):
        if str(code) >= "4":
            super().log_request(code, size)


def main():
    load()
    servers = [make_server("0.0.0.0", 5000, Cloud(), threaded=True, request_handler=Quiet),
               make_server("127.0.0.1", 8334, storage, threaded=True, request_handler=Quiet)]
    threading.Thread(target=keeper, daemon=True).start()

    def end(*_):
        try:
            save()
        finally:
            os._exit(0)

    signal.signal(signal.SIGTERM, end)
    print("Practice cloud ready", flush=True)
    threading.Thread(target=servers[1].serve_forever, daemon=True).start()
    servers[0].serve_forever()


if __name__ == "__main__":
    main()
