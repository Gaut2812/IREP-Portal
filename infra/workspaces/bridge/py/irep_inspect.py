"""Describes a notebook's variables for the panel next to it. Runs inside the student's kernel."""
import json
import types

HIDDEN = {"In", "Out", "exit", "quit", "get_ipython", "open"}


def table(value, rows=8, columns=12):
    part = value.iloc[:rows, :columns]
    return dict(columns=[str(c) for c in part.columns], rows=[[str(v)[:80] for v in row] for row in part.values.tolist()],
                types=[str(t) for t in part.dtypes], missing=[int(v) for v in value.iloc[:, :columns].isna().sum()])


def load(path, sheet=None):
    """A dataset, as pandas reads it. Returns the table and the names of the sheets of a workbook."""
    import pandas as pd
    name = path.lower()
    if name.endswith((".xlsx", ".xls")):
        with pd.ExcelFile(path) as book:
            return book.parse(sheet if sheet in book.sheet_names else 0), [str(s) for s in book.sheet_names]
    if name.endswith(".parquet"):
        return pd.read_parquet(path), []
    if name.endswith((".json", ".jsonl")):
        return pd.read_json(path, lines=name.endswith(".jsonl")), []
    return pd.read_csv(path, sep="\t" if name.endswith(".tsv") else None, engine="python"), []


def reason(path, exc):
    """Why a file cannot be shown, for a student. The technical text goes to the log of the workspace, for staff."""
    import os
    kind, ending = type(exc).__name__, os.path.splitext(path)[1].lower()
    if isinstance(exc, FileNotFoundError):
        return "This file is no longer there. Refresh the list."
    if isinstance(exc, PermissionError):
        return "You may not read this file."
    if isinstance(exc, MemoryError):
        return "This file is too large to show here. Read a part of it in a notebook with nrows."
    if os.path.getsize(path) == 0 or kind == "EmptyDataError":
        return "This file is empty."
    if isinstance(exc, ImportError):
        return f"This environment cannot read {ending} files."
    if isinstance(exc, UnicodeDecodeError):
        return "This file is not UTF-8 text. Save it again as UTF-8, or open it in a notebook with encoding=\"latin-1\"."
    what = {".xlsx": "an Excel workbook", ".xls": "an Excel workbook", ".parquet": "a Parquet file", ".json": "JSON with rows and columns",
            ".jsonl": "one JSON object per line"}.get(ending, "a table with the same columns in every row")
    return f"This file is not {what}. It may be damaged, or have the wrong name ending."


def main(path, sheet=None):
    import os
    import sys
    import traceback
    try:
        value, sheets = load(path, sheet)
        print(json.dumps(dict(rows=len(value), columns=len(value.columns), table=table(value), sheets=sheets)))
    except Exception as exc:
        try:
            with open("/proc/1/fd/2", "w") as log:  # docker logs, which students cannot see.
                log.write(f"dataset preview: {traceback.format_exc()[-3000:]}\n")
        except OSError:
            pass
        sys.exit(reason(path, exc))


def describe(value):
    kind = type(value)
    row = dict(type=kind.__name__)
    shape = getattr(value, "shape", None)
    if shape is not None:
        row["shape"] = " × ".join(map(str, tuple(shape)))
    elif hasattr(value, "__len__"):
        row["shape"] = str(len(value))
    if kind.__module__.startswith("pandas") and kind.__name__ == "DataFrame":
        row.update(bytes=int(value.memory_usage().sum()), table=table(value))
    elif hasattr(value, "nbytes"):
        row["bytes"] = int(value.nbytes)
    if isinstance(value, (int, float, str, bool, complex, type(None))) or (isinstance(value, (list, tuple, dict, set)) and len(value) < 50):
        row["value"] = repr(value)[:200]
    return row


def variables(space):
    rows = []
    for name, value in list(space.items()):
        if name.startswith("_") or name in HIDDEN or isinstance(value, (types.ModuleType, types.FunctionType, type, types.BuiltinFunctionType)):
            continue
        try:
            rows.append(dict(describe(value), name=name))
        except Exception as exc:
            rows.append(dict(name=name, type=type(value).__name__, value=f"({type(exc).__name__})"))
    return json.dumps(sorted(rows, key=lambda r: r["name"].lower())[:200])


if __name__ == "__main__":
    import sys
    main(*sys.argv[1:3])
