"""Local Argos models. Read one JSON request and write one result array per line."""

import json
import re
import sys
from functools import lru_cache
from pathlib import Path

import ctranslate2
import sentencepiece


MODELS = Path(__file__).resolve().parents[1] / ".translation" / "models"
LANGUAGES = ("ar", "en", "hi")
# Leave line breaks, sentence boundaries and final identifiers such as
# "12", "B-02" or "٣/١٢" outside the model, including during an English pivot.
SEPARATOR = re.compile(
    r"(\r\n|[\r\n]|(?<=[.!?؟।])[ \t]+|"
    r"[ \t]*(?:\b[A-Za-z]+[-_]?)?\d+(?:[./:-]\d+)*(?=[ \t]*(?:[\r\n]|$)))"
)
REPETITION = re.compile(r"(?:^|\s)(\S+)(?:\s+\1){3,}(?=\s|$)", re.IGNORECASE)


@lru_cache(maxsize=4)
def load_model(source, target):
    directory = MODELS / f"{source}_{target}"
    tokenizer = sentencepiece.SentencePieceProcessor(model_file=str(directory / "sentencepiece.model"))
    model = ctranslate2.Translator(str(directory / "model"), device="cpu", intra_threads=2)
    return tokenizer, model


def translate(source, target, texts):
    if source == target:
        return texts
    if "en" not in (source, target):
        texts = translate(source, "en", texts)
        source = "en"
    tokenizer, model = load_model(source, target)
    fields = [SEPARATOR.split(text) if text else None for text in texts]
    positions, tokens = [], []
    for i, parts in enumerate(fields):
        if not parts:
            continue
        for j in range(0, len(parts), 2):
            if any(ch.isalpha() for ch in parts[j]):
                positions.append((i, j))
                tokens.append(tokenizer.encode(parts[j], out_type=str))
    if tokens:
        # Bound decoding for pathological inputs. A truncated translation is
        # unusable, so the caller can fall back to the original field instead.
        limit = min(512, 3 * max(map(len, tokens)) + 20)
        results = model.translate_batch(
            tokens, beam_size=3, max_batch_size=16, max_input_length=0,
            max_decoding_length=limit, no_repeat_ngram_size=5, replace_unknowns=True,
        )
        for (i, j), result in zip(positions, results):
            if fields[i] is None:
                continue
            pieces = result.hypotheses[0]
            text = "".join(pieces).replace("▁", " ").strip()
            if not fields[i][j].rstrip().endswith((".", "।")):
                text = text.rstrip(".।").rstrip()
            if (len(pieces) >= limit or "<unk>" in text or REPETITION.search(text)
                    or not any(ch.isalpha() for ch in text)):
                fields[i] = None
            else:
                fields[i][j] = text
    return ["".join(parts) if parts else None for parts in fields]


def main():
    for line in sys.stdin.buffer:
        texts = []
        try:
            request = json.loads(line)
            texts = [
                text if isinstance(text, str) and 0 < len(text) <= 500 else None
                for text in request["texts"]
            ]
            source, target = request["from"], request["to"]
            if source not in LANGUAGES or target not in LANGUAGES:
                raise ValueError("Unsupported language")
            output = translate(source, target, texts)
        except Exception:
            # Never log submitted names or notes. Keep the next request usable.
            output = [None] * len(texts)
        print(json.dumps(output), flush=True)


if __name__ == "__main__":
    main()
