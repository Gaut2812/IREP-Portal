# Notebook fixtures

Used by `../nbformat.test.ts` to check that notebooks survive a read and write unchanged.

| File | Source | Licence |
|---|---|---|
| `colab-how-to-use-slideshow-mode.ipynb` | Google Colab sample notebook, `googlecolab/colabtools`, `notebooks/How_to_Use_Slideshow_Mode.ipynb` (downloaded 2026-12-14) | Apache-2.0, Copyright Google LLC |
| `kaggle-learn-pandas-tut-1.ipynb` | Kaggle Learn pandas tutorial 1 source, `Kaggle/learntools`, `notebooks/pandas/raw/tut_1.ipynb` (downloaded 2026-12-14) | Apache-2.0, Copyright Kaggle |
| `kaggle-run-shape.ipynb` | Written for these tests, **not** downloaded: the metadata Kaggle adds when it runs a notebook (`kaggle`, `papermill`, per-cell `execution` and `papermill` timings), a PNG output split into lines as some writers do, and an unknown output type | This project's licence |

The two downloaded files are unchanged copies. Kaggle's run metadata is not in any Apache-licensed file we could
find (`learntools` stores notebooks without outputs), so its shape is reproduced in the third file.
