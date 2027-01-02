"""Fine-tunes an open chat model with LoRA on a dataset downloaded from the app.

Changes model weights, unlike a prompt edit. The result is only a candidate: the
app evaluates it on held-out examples, and the owner decides whether to use it.

    uv run python train_lora.py --data reply_classification-v1.jsonl --base Qwen/Qwen3-1.7B --out output
"""

import argparse
import hashlib
import json
import random
import sys
from pathlib import Path

MIN_TRAIN, MIN_TEST = 50, 10
HEADER = {"dataset_id", "task", "version", "content_hash", "prompt_version"}
ROLES = ["system", "user", "assistant"]


class DataError(Exception):
    """The dataset cannot be used. The message tells the owner why."""


def load_dataset(path: Path) -> tuple[dict, list[dict], list[dict]]:
    lines = [json.loads(line) for line in path.read_text("utf-8").splitlines() if line.strip()]
    if not lines or not set(lines[0]) >= HEADER:
        raise DataError("This file was not downloaded from the app's Datasets section")
    header, rows = lines[0], lines[1:]
    for row in rows:
        if row.get("split") not in ("train", "test") or [item.get("role") for item in row.get("messages", [])] != ROLES:
            raise DataError("The file contains an example in an unknown format")
    train = [row["messages"] for row in rows if row["split"] == "train"]
    test = [row["messages"] for row in rows if row["split"] == "test"]
    if len(train) < MIN_TRAIN or len(test) < MIN_TEST:
        raise DataError(
            f"Not enough verified examples: {len(train)} to train and {len(test)} to test. "
            f"At least {MIN_TRAIN} and {MIN_TEST} are needed"
        )
    return header, train, test


def encode(tokenizer, messages, max_length):
    """Token ids, with everything except the answer excluded from the loss."""
    options = {"tokenize": False, "enable_thinking": False}
    prompt = tokenizer.apply_chat_template(messages[:-1], add_generation_prompt=True, **options)
    answer = messages[-1]["content"] + (tokenizer.eos_token or "")
    prompt_ids = tokenizer(prompt, add_special_tokens=False)["input_ids"]
    answer_ids = tokenizer(answer, add_special_tokens=False)["input_ids"]
    if len(prompt_ids) + len(answer_ids) > max_length:
        raise DataError(f"An example is longer than {max_length} tokens. Raise --max-length")
    return prompt_ids, answer_ids


def measure(model, tokenizer, examples, max_length):
    """Loss and share of exact answers on examples the model was not trained on."""
    import torch

    model.eval()
    losses, exact = [], 0
    with torch.no_grad():
        for messages in examples:
            prompt, answer = encode(tokenizer, messages, max_length)
            ids = torch.tensor([prompt + answer], device=model.device)
            labels = torch.tensor([[-100] * len(prompt) + answer], device=model.device)
            output = model(input_ids=ids, labels=labels)
            losses.append(output.loss.item())
            # Every answer token must be the model's first choice, as in greedy decoding.
            exact += bool((output.logits[0, len(prompt) - 1 : -1].argmax(-1) == ids[0, len(prompt) :]).all())
    return {"loss": round(sum(losses) / len(losses), 4), "exact_answers": round(exact / len(examples), 4)}


def train(args) -> dict:
    header, train_rows, test_rows = load_dataset(args.data)
    import torch
    from peft import LoraConfig, get_peft_model
    from transformers import AutoModelForCausalLM, AutoTokenizer

    random.seed(args.seed)
    torch.manual_seed(args.seed)
    device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
    tokenizer = AutoTokenizer.from_pretrained(args.base)
    if not tokenizer.chat_template:
        raise DataError("The base model has no chat template. Choose an instruction-tuned model")
    # Models that ship their own code are refused, which is the library's default.
    base = AutoModelForCausalLM.from_pretrained(args.base, dtype=torch.float16 if device == "cuda" else torch.float32)
    model = get_peft_model(
        base.to(device),
        LoraConfig(r=args.rank, lora_alpha=args.rank * 2, target_modules="all-linear", task_type="CAUSAL_LM"),
    )
    before = measure(model, tokenizer, test_rows, args.max_length)
    print(f"Before training, on {len(test_rows)} held-out examples: {before}", flush=True)

    examples = [encode(tokenizer, row, args.max_length) for row in train_rows]
    parameters = [item for item in model.parameters() if item.requires_grad]
    for item in parameters:
        item.data = item.data.float()
    optimiser = torch.optim.AdamW(parameters, lr=args.learning_rate)
    for epoch in range(args.epochs):
        model.train()
        random.shuffle(examples)
        total = 0.0
        for start in range(0, len(examples), args.batch_size):
            batch = examples[start : start + args.batch_size]
            width = max(len(prompt) + len(answer) for prompt, answer in batch)
            pad = lambda items, fill, size=width: items + [fill] * (size - len(items))  # noqa: E731
            ids = torch.tensor([pad(p + a, tokenizer.pad_token_id or 0) for p, a in batch], device=device)
            labels = torch.tensor([pad([-100] * len(p) + a, -100) for p, a in batch], device=device)
            mask = torch.tensor([pad([1] * (len(p) + len(a)), 0) for p, a in batch], device=device)
            with torch.autocast(device, torch.float16, enabled=device == "cuda"):
                loss = model(input_ids=ids, attention_mask=mask, labels=labels).loss
            if not torch.isfinite(loss):
                raise DataError("Training became unstable. Lower --learning-rate")
            loss.backward()
            torch.nn.utils.clip_grad_norm_(parameters, 1.0)
            optimiser.step()
            optimiser.zero_grad()
            total += loss.item() * len(batch)
        print(f"Epoch {epoch + 1}: training loss {total / len(examples):.4f}", flush=True)

    after = measure(model, tokenizer, test_rows, args.max_length)
    print(f"After training: {after}", flush=True)
    args.out.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(args.out / "adapter")
    if args.merge:
        merged = model.merge_and_unload()
        merged.save_pretrained(args.out / "merged")
        tokenizer.save_pretrained(args.out / "merged")
    manifest = {
        "dataset_id": header["dataset_id"],
        "dataset_hash": header["content_hash"],
        "base_model": str(args.base),
        "method": "lora",
        "artifact_sha256": hashlib.sha256((args.out / "adapter/adapter_model.safetensors").read_bytes()).hexdigest(),
        "train_examples": len(train_rows),
        "test_examples": len(test_rows),
        "metrics": {
            f"{key}_{when}": value
            for when, result in (("before", before), ("after", after))
            for key, value in result.items()
        },
    }
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", "utf-8")
    return manifest


def parse(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, required=True, help="dataset downloaded from the app")
    parser.add_argument("--base", required=True, help="open model: a Hugging Face name or a folder")
    parser.add_argument("--out", type=Path, required=True, help="new folder for the adapter and manifest")
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--rank", type=int, default=8)
    parser.add_argument("--max-length", type=int, default=2048)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--merge", action="store_true", help="also write a complete model, which Ollama can import")
    return parser.parse_args(argv)


def main(argv=None) -> int:
    args = parse(argv)
    if (args.out / "manifest.json").exists():
        print("That folder already holds a training run. Choose a new one.", file=sys.stderr)
        return 1
    try:
        train(args)
    except (DataError, OSError, json.JSONDecodeError) as error:
        print(f"Training stopped: {error}", file=sys.stderr)
        return 1
    print(f"Done. Serve the model, then upload {args.out / 'manifest.json'} in the app to register and evaluate it.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
