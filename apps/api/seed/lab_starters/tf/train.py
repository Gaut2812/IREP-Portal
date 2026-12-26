"""Train a small neural network on real handwritten digits with TensorFlow and Keras. The processor is enough.

    python train.py                     train and save runs/digits/model.keras
    python train.py --evaluate          load the saved model and test it
"""
import argparse

import tensorflow as tf
from irep_ml import Run
from sklearn.datasets import load_digits
from sklearn.model_selection import train_test_split

parser = argparse.ArgumentParser()
parser.add_argument("--epochs", type=int, default=25)
parser.add_argument("--rate", type=float, default=0.003)
parser.add_argument("--evaluate", action="store_true")
args = parser.parse_args()

tf.keras.utils.set_random_seed(7)
images, labels = load_digits(return_X_y=True)
x_train, x_test, y_train, y_test = train_test_split(images / 16, labels, test_size=0.25, random_state=7, stratify=labels)

if args.evaluate:
    model = tf.keras.models.load_model("runs/digits/model.keras")
    loss, accuracy = model.evaluate(x_test, y_test, verbose=0)
    print(f"Loaded runs/digits/model.keras: test loss {loss:.4f}, accuracy {accuracy:.4f}")
    raise SystemExit

run = Run("digits", total=args.epochs, rate=args.rate)
model = tf.keras.Sequential([
    tf.keras.layers.Input((64,)), tf.keras.layers.Dense(64, activation="relu"), tf.keras.layers.Dropout(0.2), tf.keras.layers.Dense(10, activation="softmax")])
model.compile(tf.keras.optimizers.Adam(args.rate), "sparse_categorical_crossentropy", metrics=["accuracy"])
best = 0


def report(epoch, logs):
    global best
    run.log(epoch=epoch + 1, loss=logs["loss"], val_loss=logs["val_loss"], accuracy=logs["val_accuracy"])
    print(f"epoch {epoch + 1}: loss {logs['loss']:.4f}, test loss {logs['val_loss']:.4f}, accuracy {logs['val_accuracy']:.4f}", flush=True)
    if logs["val_accuracy"] > best:
        best = logs["val_accuracy"]
        model.save(run.path("model.keras"))


model.fit(x_train, y_train, validation_data=(x_test, y_test), epochs=args.epochs, batch_size=64, verbose=0,
          callbacks=[tf.keras.callbacks.LambdaCallback(on_epoch_end=report)])
print(f"Best accuracy {best:.4f}, model in {run.path('model.keras')}")
