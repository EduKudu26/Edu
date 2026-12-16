"""Berechnet die Text-Vektoren für das Szenen-Modell (einmalig, nicht in der App).

Aufruf:  python scripts/scene-embeddings.py <ordner-mit-mobileclip_s0>
Der Ordner braucht tokenizer.json und onnx/text_model.onnx (Xenova/mobileclip_s0).
Schreibt public/models/scene_text.bin: Float32, eine Zeile (512 Werte) je Szene.
"""
import json, sys, pathlib
import numpy as np, onnxruntime as ort
from tokenizers import Tokenizer

root = pathlib.Path(sys.argv[1])
here = pathlib.Path(__file__).resolve().parent.parent
scenes = json.loads((here / 'src/composition/scenes.json').read_text(encoding='utf-8'))['scenes']
tok = Tokenizer.from_file(str(root / 'tokenizer.json'))
sess = ort.InferenceSession(str(root / 'onnx/text_model.onnx'))
TEMPLATES = ['a photo of {}.', 'a picture of {}.', '{}']

def embed(texts):
    ids = np.zeros((len(texts), 77), dtype=np.int64)
    for i, t in enumerate(texts):
        e = tok.encode(t.lower()).ids[:77]
        ids[i, :len(e)] = e
    v = sess.run(None, {'input_ids': ids})[0]
    return v / np.linalg.norm(v, axis=1, keepdims=True)

rows = []
for s in scenes:
    texts = [t.format(p) for p in s['prompts'] for t in TEMPLATES]
    m = embed(texts).mean(axis=0)
    rows.append(m / np.linalg.norm(m))
out = np.stack(rows).astype(np.float32)
(here / 'public/models/scene_text.bin').write_bytes(out.tobytes())
print(out.shape, 'geschrieben')
