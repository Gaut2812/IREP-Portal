"""Record training metrics so that the AI lab can draw them. It writes plain files in the project:

    from irep_ml import Run
    run = Run("digits", total=20)
    for epoch in range(20):
        ...
        run.log(epoch=epoch + 1, loss=loss, accuracy=accuracy)
    path = run.path("model.pt")      # runs/digits/model.pt
"""
import json
import os
import time
from pathlib import Path


class Run:
    def __init__(self, name, total=None, **settings):
        self.folder = Path("/workspace/runs", name)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.steps = 0
        (self.folder / "metrics.jsonl").write_text("")
        (self.folder / "run.json").write_text(json.dumps(dict(total=total, settings=settings, job=os.environ.get("IREP_JOB"), start=time.time()), default=str))

    def log(self, **metrics):
        self.steps += 1
        row = {k: float(v) if hasattr(v, "__float__") else v for k, v in metrics.items()}
        row.setdefault("step", row.get("epoch", self.steps))
        with open(self.folder / "metrics.jsonl", "a") as file:
            file.write(json.dumps(dict(row, time=time.time())) + "\n")

    def path(self, name):
        return str(self.folder / name)

    def keras(self):
        """A callback for model.fit(..., callbacks=[run.keras()])."""
        from tensorflow import keras
        return keras.callbacks.LambdaCallback(on_epoch_end=lambda epoch, logs: self.log(epoch=epoch + 1, **(logs or {})))
