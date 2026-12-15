/**
 * Python run inside the mock kernel's Pyodide (and by `python-helper.test.ts` in plain CPython). It behaves like
 * IPython where students notice:
 * - the value of a cell's last expression is its result (`Out[n]`), unless the cell ends with `;`;
 * - rich results through `_repr_html_`, `_repr_markdown_`, `_repr_svg_`, `_repr_png_`, `_repr_jpeg_`, `_repr_latex_`;
 * - `display(obj)` shows an object without ending the cell;
 * - matplotlib figures made in a cell are shown after it as PNG images, then closed;
 * - a traceback lists only the cell's own frames;
 * - `input()` returns an empty answer with a note on stderr (v1 has no input box).
 *
 * Output goes to `_irep_emit(kind, text)`, which the host provides: kind "stdout" / "stderr" with text, or
 * "display" with a JSON mime bundle. `_irep_run` returns its result as JSON text, so no Python objects cross over.
 */
export const KERNEL_HELPER = String.raw`
import ast, base64, builtins, io, json, os, re, sys, traceback

os.environ.setdefault("MPLBACKEND", "AGG")

class _IrepStream:
    def __init__(self, name):
        self.name = name
    def write(self, s):
        if s:
            _irep_emit(self.name, s)
        return len(s)
    def flush(self):
        pass
    def isatty(self):
        return False

def _irep_input(prompt=""):
    sys.stderr.write("input() is not available in the lab notebook: it returned an empty answer.\n")
    return ""

_REPRS = (
    ("_repr_html_", "text/html"), ("_repr_markdown_", "text/markdown"), ("_repr_svg_", "image/svg+xml"),
    ("_repr_png_", "image/png"), ("_repr_jpeg_", "image/jpeg"), ("_repr_latex_", "text/latex"),
)

def _irep_bundle(obj):
    data = {"text/plain": repr(obj)}
    for meth, mime in _REPRS:
        f = getattr(obj, meth, None)
        if not callable(f):
            continue
        try:
            v = f()
        except Exception:
            continue
        if isinstance(v, tuple):
            v = v[0]
        if v is None:
            continue
        if isinstance(v, bytes):
            v = base64.b64encode(v).decode("ascii")
        data[mime] = v
    return data

def _irep_display(*objs):
    for o in objs:
        _irep_emit("display", json.dumps(_irep_bundle(o)))

def _irep_figures():
    plt = sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    for num in plt.get_fignums():
        fig = plt.figure(num)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", bbox_inches="tight")
        w, h = fig.get_size_inches() * fig.dpi
        _irep_emit("display", json.dumps({
            "image/png": base64.b64encode(buf.getvalue()).decode("ascii"),
            "text/plain": "<Figure size %dx%d with %d Axes>" % (int(w), int(h), len(fig.axes)),
        }))
    plt.close("all")

_irep_ns = {}

def _irep_reset():
    _irep_ns.clear()
    _irep_ns.update({"__name__": "__main__", "__builtins__": builtins, "display": _irep_display})

_irep_reset()

def _irep_traceback(e):
    tb = e.__traceback__
    while tb is not None and not tb.tb_frame.f_code.co_filename.startswith("<cell"):
        tb = tb.tb_next
    return [line.rstrip("\n") for line in traceback.format_exception(type(e), e, tb)]

def _irep_run(code, count):
    filename = "<cell %d>" % count
    out, err, inp = sys.stdout, sys.stderr, builtins.input
    sys.stdout, sys.stderr, builtins.input = _IrepStream("stdout"), _IrepStream("stderr"), _irep_input
    try:
        tree = ast.parse(code, filename, "exec")
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        exec(compile(tree, filename, "exec"), _irep_ns)
        value = eval(compile(last, filename, "eval"), _irep_ns) if last is not None else None
        _irep_figures()
        hidden = re.sub(r"#.*$", "", code.rstrip().splitlines()[-1] if code.strip() else "").rstrip().endswith(";")
        if value is None or hidden:
            return json.dumps({"status": "ok"})
        _irep_ns["_"] = value
        return json.dumps({"status": "ok", "result": _irep_bundle(value)})
    except BaseException as e:
        try:
            _irep_figures()
        except Exception:
            pass
        return json.dumps({"status": "error", "ename": type(e).__name__, "evalue": str(e), "traceback": _irep_traceback(e)})
    finally:
        sys.stdout, sys.stderr, builtins.input = out, err, inp

_NAME = re.compile(r"[A-Za-z_][\w.]*$")

def _irep_complete(code, cursor):
    import rlcompleter
    m = _NAME.search(code[:cursor])
    token = m.group(0) if m else ""
    matches = []
    if token:
        c = rlcompleter.Completer(_irep_ns)
        i = 0
        while i < 200:
            s = c.complete(token, i)
            if s is None:
                break
            matches.append(s.rstrip("("))
            i += 1
    return json.dumps({"matches": sorted(set(matches)), "cursor_start": cursor - len(token), "cursor_end": cursor})

def _irep_inspect(code, cursor):
    import inspect
    before = _NAME.search(code[:cursor])
    after = re.match(r"\w*", code[cursor:])
    name = (before.group(0) if before else "") + (after.group(0) if after else "")
    if not name:
        return json.dumps({"found": False, "data": {}})
    obj = _irep_ns
    try:
        parts = name.split(".")
        obj = _irep_ns[parts[0]] if parts[0] in _irep_ns else getattr(builtins, parts[0])
        for p in parts[1:]:
            obj = getattr(obj, p)
    except Exception:
        return json.dumps({"found": False, "data": {}})
    sig = ""
    try:
        sig = str(inspect.signature(obj))
    except Exception:
        pass
    doc = inspect.getdoc(obj) or ""
    text = "%s%s\nType: %s\n\n%s" % (name, sig, type(obj).__name__, doc)
    return json.dumps({"found": True, "data": {"text/plain": text.rstrip()}})

_HIDDEN_TYPES = ("module", "function", "builtin_function_or_method", "type", "method")

def _irep_short(text, limit=200):
    text = " ".join(str(text).split())
    return text if len(text) <= limit else text[:limit - 1] + "\u2026"

def _irep_variables():
    # The Variables panel (plan 5.3): what the student made, not modules, functions or the helper's own names.
    out = []
    for name in sorted(_irep_ns):
        if name.startswith("_") or name in ("display", "In", "Out", "exit", "quit", "get_ipython"):
            continue
        v = _irep_ns[name]
        kind = type(v).__name__
        if kind in _HIDDEN_TYPES:
            continue
        item = {"name": name, "type": kind}
        try:
            shape = getattr(v, "shape", None)
            if isinstance(shape, tuple):
                item["shape"] = str(shape)
            elif isinstance(v, (list, tuple, dict, set, frozenset)):
                item["shape"] = "%d items" % len(v)
            cols = getattr(v, "columns", None)
            if kind == "DataFrame" and cols is not None:
                preview = "columns: " + ", ".join(str(c) for c in cols)
            elif kind in ("Series", "ndarray") and hasattr(v, "dtype"):
                preview = "dtype: %s" % v.dtype
            else:
                preview = repr(v)
        except Exception:
            preview = "<%s>" % kind
        item["preview"] = _irep_short(preview)
        out.append(item)
        if len(out) >= 200:
            break
    return json.dumps(out)
`;
