import json

import pytest

from train_lora import DataError, load_dataset, main

HEADER = {"dataset_id": "d", "task": "reply_classification", "version": 1, "content_hash": "h", "prompt_version": "p"}


def write(path, train, test, header=HEADER):
    messages = [{"role": role, "content": "x"} for role in ("system", "user", "assistant")]
    rows = [{"split": "train", "messages": messages}] * train + [{"split": "test", "messages": messages}] * test
    path.write_text("\n".join(json.dumps(item) for item in ([header] if header else []) + rows), "utf-8")
    return path


def test_loads_both_splits(tmp_path):
    header, train, test = load_dataset(write(tmp_path / "a.jsonl", 50, 10))
    assert (header["content_hash"], len(train), len(test)) == ("h", 50, 10)


@pytest.mark.parametrize("sizes", [(49, 10), (50, 9), (0, 0)])
def test_refuses_too_few_examples(tmp_path, sizes):
    with pytest.raises(DataError, match="Not enough verified examples"):
        load_dataset(write(tmp_path / "a.jsonl", *sizes))


def test_refuses_files_from_elsewhere(tmp_path):
    with pytest.raises(DataError, match="not downloaded"):
        load_dataset(write(tmp_path / "a.jsonl", 60, 20, header=None))


def test_reports_problems_and_never_overwrites_a_run(tmp_path, capsys):
    data = write(tmp_path / "a.jsonl", 1, 1)
    assert main(["--data", str(data), "--base", "none", "--out", str(tmp_path / "out")]) == 1
    assert "Not enough" in capsys.readouterr().err
    (tmp_path / "manifest.json").write_text("{}")
    assert main(["--data", str(data), "--base", "none", "--out", str(tmp_path)]) == 1
    assert "already holds" in capsys.readouterr().err
