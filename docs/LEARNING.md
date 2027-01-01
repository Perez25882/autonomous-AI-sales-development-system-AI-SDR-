# Learning and model evaluation

Three different things can improve. The app never confuses them.

| Change | What it is | Label in the app |
|---|---|---|
| Prompt edit | New instructions, same model | New prompt version |
| Scoring weights | A small formula fitted to your outcomes | Learned scoring |
| Fine-tuning | The model's weights were trained | `fine_tuned`, only with a training manifest |

## Evaluating a model
1. Settings shows which providers are connected. In **AI and learning**, add a model for a task.
2. Run its evaluation. The model answers a fixed set of cases, and is compared with the built-in rules or template.
3. If it passes, you may turn it on. Nothing is turned on automatically.

Pass marks:
- **Reply classification:** every opt-out in the set is caught and accuracy is higher than the rules alone. Scores describe the system as it runs, where rules look for opt-outs before the model does. The model's own opt-out recall is recorded separately as `unaided_opt_out_recall`.
- **Drafts and demo text:** at least 75% of answers pass every check, such as naming the company, citing known evidence and making no promises.

The built-in sets are small and written for this project. They catch unsuitable models; they do not measure sales results. If a provider cannot be reached, no evaluation is recorded.

## Datasets
Only replies whose label you confirmed enter a classification dataset, and only messages you approved and sent enter a drafting one. Datasets are frozen, versioned, hashed and split into training and test examples. Deleting a message or company also deletes the examples made from it.

## Learned scoring
Needs at least 40 recorded outcomes, with at least 10 won and 10 lost. It trains on 70%, is tested on the other 30%, and can be turned on only if it beats the default weights by at least 0.02.

## Fine-tuning
`services/training/train_lora.py` trains a LoRA adapter on your own computer or a rented GPU. It needs at least 50 training and 10 test examples.

```bash
cd services/training
uv sync
uv run python train_lora.py --data reply_classification-v1.jsonl --base Qwen/Qwen3-1.7B --out output --merge
```

1. Download the dataset from **AI and learning**.
2. Run the program. It measures the model on held-out examples before and after, and writes `manifest.json` with hashes of the dataset and the result.
3. Serve the merged model where the app can reach it, through any server with an OpenAI-compatible chat endpoint at `OLLAMA_BASE_URL`. For Ollama, convert `output/merged` to GGUF with llama.cpp, then run `ollama create NAME -f Modelfile` with `FROM ./model.gguf`. Importing the folder directly failed in our test with Ollama 0.40.26 on Linux, and the GGUF route has not been tested here.
4. Upload `manifest.json` to register the model. The app checks that it belongs to a dataset it exported.
5. Evaluate it like any other model, then decide.

The dataset contains text from real conversations. Keep it private and delete it when you are done. `.gitignore` covers `*.jsonl` and model files.

**No model has been fine-tuned for use.** The steps were tested with invented examples and a very small model, served by a small test server instead of Ollama.
