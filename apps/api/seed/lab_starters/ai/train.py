"""Train a small neural network on real handwritten digits (included in scikit-learn, so nothing is downloaded).

    python train.py                     train and save runs/digits/model.pt
    python train.py --evaluate          load the saved weights and test them
    python train.py --epochs 60 --device cuda
"""
import argparse

import torch
from irep_ml import Run
from sklearn.datasets import load_digits
from sklearn.model_selection import train_test_split
from torch import nn

parser = argparse.ArgumentParser()
parser.add_argument("--epochs", type=int, default=25)
parser.add_argument("--rate", type=float, default=0.003)
parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
parser.add_argument("--evaluate", action="store_true")
args = parser.parse_args()

torch.manual_seed(7)
images, labels = load_digits(return_X_y=True)
x_train, x_test, y_train, y_test = train_test_split(images / 16, labels, test_size=0.25, random_state=7, stratify=labels)
x_train, x_test = (torch.tensor(x, dtype=torch.float32, device=args.device) for x in (x_train, x_test))
y_train, y_test = (torch.tensor(y, device=args.device) for y in (y_train, y_test))

model = nn.Sequential(nn.Linear(64, 64), nn.ReLU(), nn.Dropout(0.2), nn.Linear(64, 10)).to(args.device)
measure = nn.CrossEntropyLoss()


def evaluate():
    model.eval()
    with torch.no_grad():
        scores = model(x_test)
    return measure(scores, y_test).item(), (scores.argmax(1) == y_test).float().mean().item()


if args.evaluate:
    model.load_state_dict(torch.load("runs/digits/model.pt", map_location=args.device))
    loss, accuracy = evaluate()
    print(f"Loaded runs/digits/model.pt: test loss {loss:.4f}, accuracy {accuracy:.4f}")
    raise SystemExit

print("Training on", torch.cuda.get_device_name() + " (cuda)" if args.device.startswith("cuda") else "the processor (cpu)", flush=True)
run = Run("digits", total=args.epochs, rate=args.rate, device=args.device)
optimizer = torch.optim.Adam(model.parameters(), lr=args.rate)
best = 0
try:
    for epoch in range(1, args.epochs + 1):
        model.train()
        total = 0
        for part in torch.randperm(len(x_train), device=args.device).split(64):
            optimizer.zero_grad()
            loss = measure(model(x_train[part]), y_train[part])
            loss.backward()
            optimizer.step()
            total += loss.item() * len(part)
        test_loss, accuracy = evaluate()
        run.log(epoch=epoch, loss=total / len(x_train), val_loss=test_loss, accuracy=accuracy)
        print(f"epoch {epoch}: loss {total / len(x_train):.4f}, test loss {test_loss:.4f}, accuracy {accuracy:.4f}")
        if accuracy > best:
            best = accuracy
            torch.save(model.state_dict(), run.path("model.pt"))
except KeyboardInterrupt:
    print("Stopped. The best weights so far are saved.")
print(f"Best accuracy {best:.4f}, weights in {run.path('model.pt')}")
