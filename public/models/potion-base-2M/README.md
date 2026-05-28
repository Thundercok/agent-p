Search model used by "describe to find" search.

Source: minishlab/potion-base-2M on Hugging Face (MIT licence), a Model2Vec static embedding
distilled from BAAI/bge-base-en-v1.5. Converted to int8 with per-row scales by
scripts/build-static-model.mjs:

    node scripts/build-static-model.mjs model.safetensors tokenizer.json all public/models/potion-base-2M

model.bin: 29,528 tokens x 64 dimensions. vocab.txt: the WordPiece vocabulary, one token per line.
