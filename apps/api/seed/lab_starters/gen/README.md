# Generative AI

Six short notebooks. Open them in this order, or start with the one you need.

1. `01-transformers.ipynb`: how a language model turns text into tokens and predicts the next one
2. `02-local-model.ipynb`: write text with a small model that runs on this computer
3. `03-embeddings.ipynb`: compare the meaning of sentences
4. `04-prompts.ipynb`: try several prompts for one task and compare the answers
5. `05-rag.ipynb`: answer questions from your own documents (retrieval-augmented generation)
6. `06-evaluation.ipynb`: measure the answers instead of trusting the first impression

Nothing here needs an account, a key or a paid service. The models come from Hugging Face once (about 270 MB for the
language model and 90 MB for the embeddings) and stay in your workspace. They are small, so expect simple and sometimes
wrong answers. That is part of the exercise.

Each open notebook keeps its model in memory. When you are done with one, stop its kernel (Kernel > Shut Down Kernel)
before you start the next one. With several notebooks at once the workspace runs out of memory and becomes very slow.
