# Notebook Workspace

The notebook profile installs [JupyterLab 4.7.0](https://pypi.org/project/jupyterlab/4.7.0/) under the BSD 3-Clause license on the digest-pinned Python 3.11.15 slim Bookworm base. The locally built image includes NumPy, pandas, SciPy, Matplotlib, Seaborn, scikit-learn, Pillow, headless OpenCV, IPython, ipykernel and Plotly. The base and JupyterLab version are pinned. Transitive Python, Debian and web packages still need a complete lockfile and image inventory for release.

Start the notebook image through the [local setup](IREP_VIRTUAL_LAB_SETUP.md). The manager runs JupyterLab under UID 1000, with the content root /workspace and an independent per-session Jupyter token. The gateway supplies this credential on the private upstream hop and supports kernel and terminal WebSockets. Remote-host acceptance is confined to the internal container. No global disablement of XSRF protection, authentication or portal headers is required. See [Jupyter Server configuration](https://jupyter-server.readthedocs.io/en/latest/other/full-config.html) and [server security](https://jupyter-server.readthedocs.io/en/latest/operators/security.html).

Use the JupyterLab launcher to create a Python notebook, open existing notebooks from the file browser or upload a dataset. Use Shift+Enter to execute a cell. Save before using the workspace switch. Python and compatible science projects reuse the volume across both tools. Kernel memory, background processes and temporary package installs end on stop. Use files for durable results. Native notebook commands cover restart, interrupt, Markdown, terminal and export. Some exporters require external tools, including TeX for certain PDF exports. No third-party variable inspector is bundled.

```python
import numpy as np
from sklearn.tree import DecisionTreeClassifier
print(np.arange(10))
X = [[0], [1], [2], [3]]
y = [0, 0, 1, 1]
clf = DecisionTreeClassifier().fit(X, y)
print("Training accuracy", clf.score(X, y))
```

This checks execution on a tiny training set. It does not measure generalization. The optional AI builds use a separate torch, torchvision, Transformers and Ultralytics profile and a separate tensorflow-cpu profile. Build only what the course needs with `docker compose -f infra/workspaces/images.yml --profile ai build torch` or replace torch with tensorflow. Review framework and weight licenses before distribution. Upload approved weights for offline use. These optional builds require more disk and memory and have not been validated. No CUDA packages are required for the default CPU profile.
