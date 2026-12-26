"""Loads the two small models of these notebooks once per kernel."""
import functools

import torch
from transformers import AutoModel, AutoModelForCausalLM, AutoTokenizer

CHAT = "HuggingFaceTB/SmolLM2-135M-Instruct"
MEANING = "sentence-transformers/all-MiniLM-L6-v2"
DEVICE = "cuda" if torch.cuda.is_available() else "cpu"


@functools.cache
def chat_model():
    return AutoTokenizer.from_pretrained(CHAT), AutoModelForCausalLM.from_pretrained(CHAT, dtype=torch.float32).to(DEVICE).eval()


@functools.cache
def meaning_model():
    return AutoTokenizer.from_pretrained(MEANING), AutoModel.from_pretrained(MEANING, dtype=torch.float32).to(DEVICE).eval()


def ask(prompt, system="You are a helpful assistant. Answer briefly.", tokens=80, temperature=0.0):
    """The answer of the local model. With temperature 0 the same prompt always gives the same answer."""
    tokenizer, model = chat_model()
    text = tokenizer.apply_chat_template([dict(role="system", content=system), dict(role="user", content=prompt)],
                                         tokenize=False, add_generation_prompt=True)
    inputs = tokenizer(text, return_tensors="pt").to(DEVICE)
    options = dict(do_sample=True, temperature=temperature, top_p=0.9) if temperature else dict(do_sample=False)
    with torch.no_grad():
        out = model.generate(**inputs, max_new_tokens=tokens, pad_token_id=tokenizer.eos_token_id, **options)
    return tokenizer.decode(out[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True).strip()


def embed(texts):
    """One vector of length 1 per text. The dot product of two vectors tells how close their meaning is."""
    tokenizer, model = meaning_model()
    inputs = tokenizer(list(texts), padding=True, truncation=True, return_tensors="pt").to(DEVICE)
    with torch.no_grad():
        states = model(**inputs).last_hidden_state
    mask = inputs["attention_mask"].unsqueeze(-1)
    return torch.nn.functional.normalize((states * mask).sum(1) / mask.sum(1), dim=1).cpu().numpy()
