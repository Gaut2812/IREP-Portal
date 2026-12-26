# Runs once in every notebook kernel (PYTHONSTARTUP). The kernel itself draws into the notebook. Programs that it starts,
# for example with !python plot.py, have no notebook and no window: they get Agg, so that savefig after show still works.
def _irep_charts():
    import os
    import sys
    if "ipykernel" not in sys.modules:
        return
    try:
        import matplotlib
        matplotlib.use("module://matplotlib_inline.backend_inline")
    except Exception:  # Charts are an extra. A kernel must start without them, too.
        return
    os.environ["MPLBACKEND"] = "Agg"


_irep_charts()
del _irep_charts
