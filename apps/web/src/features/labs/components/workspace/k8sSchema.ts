/**
 * A compact Kubernetes schema for the YAML tab's completion and hover (monaco-yaml): the objects the Docker & K8s labs
 * use (Pod, Deployment, Service, ConfigMap, Secret, Namespace, Ingress) and their common fields. It is not the full
 * OpenAPI schema (megabytes): unknown fields are allowed, and Validate (server-side, the cluster's own rules) stays the
 * judge. Loaded with the YAML tab only.
 */
type Schema = Record<string, unknown>;

const str = (description: string, extra: Schema = {}): Schema => ({ type: "string", description, ...extra });
const int = (description: string, extra: Schema = {}): Schema => ({ type: "integer", description, ...extra });
const obj = (description: string, properties: Record<string, Schema>, extra: Schema = {}): Schema =>
  ({ type: "object", description, properties, ...extra });
const arr = (description: string, items: Schema): Schema => ({ type: "array", description, items });
const ref = (name: string, description?: string): Schema => ({ $ref: `#/definitions/${name}`, ...(description ? { description } : {}) });
const map = (description: string): Schema => ({ type: "object", description, additionalProperties: { type: "string" } });

const KINDS: Record<string, { apiVersion: string; spec?: string; description: string }> = {
  Pod: { apiVersion: "v1", spec: "podSpec", description: "One or more containers that run together on a node." },
  Deployment: { apiVersion: "apps/v1", spec: "deploymentSpec", description: "Keeps a number of identical pods running and rolls out new versions." },
  Service: { apiVersion: "v1", spec: "serviceSpec", description: "A stable name and address for a set of pods." },
  ConfigMap: { apiVersion: "v1", description: "Settings as key-value pairs, used as environment variables or files." },
  Secret: { apiVersion: "v1", description: "Like a ConfigMap, for passwords and keys (values in data are base64)." },
  Namespace: { apiVersion: "v1", description: "A named group of objects in the cluster." },
  Ingress: { apiVersion: "networking.k8s.io/v1", spec: "ingressSpec", description: "HTTP routes from outside the cluster to services." },
};

const probe = obj("A check the kubelet runs on the container.", {
  httpGet: obj("Passes when GET on this path answers 200–399.", { path: str("URL path, e.g. /health."), port: ref("intOrString", "Container port number or name.") }),
  tcpSocket: obj("Passes when the port accepts a connection.", { port: ref("intOrString", "Container port number or name.") }),
  exec: obj("Passes when the command exits 0.", { command: arr("Command and arguments.", { type: "string" }) }),
  initialDelaySeconds: int("Seconds to wait after the container starts."),
  periodSeconds: int("Seconds between checks (default 10)."),
  timeoutSeconds: int("Seconds before a check times out (default 1)."),
  failureThreshold: int("Failures in a row before the probe fails (default 3)."),
});

/** Completion labels the snippet that fills in an object's required fields with its schema title. */
const TITLES: Record<string, string> = {
  objectMeta: "metadata (name, labels)", labelSelector: "selector (matchLabels)", container: "container (name, image)",
  podSpec: "pod spec (containers)", deploymentSpec: "Deployment spec (selector, template)",
  serviceSpec: "Service spec (selector, ports)", ingressSpec: "Ingress spec (rules)",
};

export const K8S_SCHEMA: Schema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "Kubernetes object (lab subset)",
  type: "object",
  required: ["apiVersion", "kind", "metadata"],
  properties: {
    apiVersion: str("API group and version of the object.", { enum: [...new Set(Object.values(KINDS).map((k) => k.apiVersion))] }),
    kind: { type: "string", description: "The type of object.", enum: Object.keys(KINDS),
      markdownEnumDescriptions: Object.values(KINDS).map((k) => k.description) },
    metadata: ref("objectMeta"),
    data: map("Keys and values (ConfigMap, Secret)."),
    stringData: map("Secret values in plain text; the cluster encodes them."),
    spec: { type: "object", description: "The desired state of the object." },
  },
  allOf: Object.entries(KINDS).map(([kind, k]) => ({
    if: { properties: { kind: { const: kind } }, required: ["kind"] },
    then: { properties: { apiVersion: { const: k.apiVersion }, ...(k.spec ? { spec: ref(k.spec) } : {}) } },
  })),
  definitions: {
    intOrString: { anyOf: [{ type: "integer" }, { type: "string" }] },
    objectMeta: obj("Name, namespace and labels.", {
      name: str("Unique name within the namespace (lowercase letters, digits and -)."),
      namespace: str("Namespace (default: default)."),
      labels: map("Labels used by selectors, e.g. app: web."),
      annotations: map("Notes for tools; not used for selection."),
    }),
    labelSelector: obj("Which pods this applies to.", { matchLabels: map("Pods with all of these labels.") }),
    container: obj("A container in the pod.", {
      name: str("Container name."),
      image: str("Image to run, e.g. nginx:1.27."),
      imagePullPolicy: str("When to pull the image.", { enum: ["Always", "IfNotPresent", "Never"] }),
      command: arr("Replaces the image's ENTRYPOINT.", { type: "string" }),
      args: arr("Replaces the image's CMD.", { type: "string" }),
      ports: arr("Ports the container listens on.", obj("A container port.", {
        containerPort: int("Port number in the container."), name: str("Port name."),
        protocol: str("Protocol.", { enum: ["TCP", "UDP", "SCTP"] }),
      }, { required: ["containerPort"] })),
      env: arr("Environment variables.", obj("An environment variable.", {
        name: str("Variable name."), value: str("Value."),
        valueFrom: obj("Take the value from a ConfigMap or Secret.", {
          configMapKeyRef: obj("A key of a ConfigMap.", { name: str("ConfigMap name."), key: str("Key.") }),
          secretKeyRef: obj("A key of a Secret.", { name: str("Secret name."), key: str("Key.") }),
        }),
      }, { required: ["name"] })),
      envFrom: arr("All keys of a ConfigMap or Secret as variables.", obj("Source.", {
        configMapRef: obj("ConfigMap.", { name: str("ConfigMap name.") }), secretRef: obj("Secret.", { name: str("Secret name.") }),
      })),
      resources: obj("CPU and memory.", {
        requests: obj("What the scheduler reserves.", { cpu: ref("intOrString", "e.g. 100m"), memory: str("e.g. 128Mi") }),
        limits: obj("The most the container may use.", { cpu: ref("intOrString", "e.g. 500m"), memory: str("e.g. 256Mi") }),
      }),
      readinessProbe: { ...probe, description: "Traffic is sent only while this passes." },
      livenessProbe: { ...probe, description: "The container is restarted when this fails." },
      startupProbe: { ...probe, description: "Holds the other probes until the app has started." },
      volumeMounts: arr("Where volumes appear in the container.", obj("A mount.", {
        name: str("Volume name (from spec.volumes)."), mountPath: str("Path in the container."), readOnly: { type: "boolean" },
      }, { required: ["name", "mountPath"] })),
    }, { required: ["name", "image"] }),
    podSpec: obj("Containers and volumes of the pod.", {
      containers: arr("Containers in the pod.", ref("container")),
      initContainers: arr("Containers that run to completion before the others start.", ref("container")),
      restartPolicy: str("When to restart containers.", { enum: ["Always", "OnFailure", "Never"] }),
      nodeSelector: map("Run only on nodes with these labels."),
      volumes: arr("Volumes the containers can mount.", obj("A volume.", {
        name: str("Volume name."),
        emptyDir: { type: "object", description: "A scratch folder that lives as long as the pod." },
        configMap: obj("Files from a ConfigMap.", { name: str("ConfigMap name.") }),
        secret: obj("Files from a Secret.", { secretName: str("Secret name.") }),
      }, { required: ["name"] })),
    }, { required: ["containers"] }),
    deploymentSpec: obj("Replicas and the pod template.", {
      replicas: int("Number of pods to keep running.", { minimum: 0 }),
      selector: ref("labelSelector"),
      template: obj("The pods to create.", { metadata: ref("objectMeta"), spec: ref("podSpec") }),
      strategy: obj("How to replace old pods.", {
        type: str("Rollout type.", { enum: ["RollingUpdate", "Recreate"] }),
        rollingUpdate: obj("Rolling update limits.", { maxSurge: ref("intOrString"), maxUnavailable: ref("intOrString") }),
      }),
    }, { required: ["selector", "template"] }),
    serviceSpec: obj("Which pods, and the ports to expose.", {
      type: str("How the service is reached.", { enum: ["ClusterIP", "NodePort", "LoadBalancer", "ExternalName"] }),
      selector: map("Pods with these labels receive the traffic."),
      ports: arr("Ports of the service.", obj("A service port.", {
        name: str("Port name (needed with more than one port)."),
        port: int("Port the service listens on."),
        targetPort: ref("intOrString", "Container port number or name (default: port)."),
        nodePort: int("Port on every node (30000–32767), for NodePort and LoadBalancer.", { minimum: 30000, maximum: 32767 }),
        protocol: str("Protocol.", { enum: ["TCP", "UDP", "SCTP"] }),
      }, { required: ["port"] })),
    }),
    ingressSpec: obj("HTTP routes.", {
      ingressClassName: str("Which ingress controller handles this."),
      rules: arr("Routes by host and path.", obj("A rule.", {
        host: str("Host name, e.g. app.local."),
        http: obj("Paths.", {
          paths: arr("Paths.", obj("A path.", {
            path: str("URL path, e.g. /."),
            pathType: str("How the path matches.", { enum: ["Prefix", "Exact", "ImplementationSpecific"] }),
            backend: obj("Where to send it.", {
              service: obj("A service.", { name: str("Service name."), port: obj("Service port.", { number: int("Port number."), name: str("Port name.") }) }),
            }),
          }, { required: ["path", "pathType", "backend"] })),
        }),
      })),
    }),
  },
};

for (const [name, title] of Object.entries(TITLES)) (K8S_SCHEMA.definitions as Record<string, Schema>)[name].title = title;
