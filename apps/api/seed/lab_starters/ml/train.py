"""Train a small neural network on real handwritten digits with scikit-learn. The processor is enough.

    python train.py                     train and save runs/digits/model.joblib
    python train.py --evaluate          load the saved model and test it
    python train.py --epochs 60 --rate 0.001
"""
import argparse

import joblib
from irep_ml import Run
from sklearn.datasets import load_digits
from sklearn.metrics import accuracy_score, log_loss
from sklearn.model_selection import train_test_split
from sklearn.neural_network import MLPClassifier

parser = argparse.ArgumentParser()
parser.add_argument("--epochs", type=int, default=25)
parser.add_argument("--rate", type=float, default=0.003)
parser.add_argument("--evaluate", action="store_true")
args = parser.parse_args()

images, labels = load_digits(return_X_y=True)
x_train, x_test, y_train, y_test = train_test_split(images / 16, labels, test_size=0.25, random_state=7, stratify=labels)

if args.evaluate:
    model = joblib.load("runs/digits/model.joblib")
    print(f"Loaded runs/digits/model.joblib: accuracy {accuracy_score(y_test, model.predict(x_test)):.4f}")
    raise SystemExit

run = Run("digits", total=args.epochs, rate=args.rate)
model = MLPClassifier(hidden_layer_sizes=(64,), learning_rate_init=args.rate, random_state=7)
best = 0
for epoch in range(1, args.epochs + 1):
    model.partial_fit(x_train, y_train, classes=range(10))  # One pass over the training data.
    loss, accuracy = log_loss(y_test, model.predict_proba(x_test)), accuracy_score(y_test, model.predict(x_test))
    run.log(epoch=epoch, loss=model.loss_, val_loss=loss, accuracy=accuracy)
    print(f"epoch {epoch}: loss {model.loss_:.4f}, test loss {loss:.4f}, accuracy {accuracy:.4f}", flush=True)
    if accuracy > best:
        best = accuracy
        joblib.dump(model, run.path("model.joblib"))
print(f"Best accuracy {best:.4f}, model in {run.path('model.joblib')}")
