# Einmalig: verkleinert das Bildmodell (Xenova/mobileclip_s0, onnx/vision_model.onnx).
# Aufruf: python scripts/pack-scene-model.py <vision_model.onnx> public/models/scene_s0.onnx int8
"""Gewichte des Bildmodells als int8 (pro Kanal) bzw. fp16 speichern; beim Laden
rechnet ein Cast+Mul sie zurück (ORT faltet das einmalig beim Start)."""
import sys, numpy as np, onnx
from onnx import numpy_helper, helper, TensorProto
src, dst, mode = sys.argv[1], sys.argv[2], sys.argv[3]   # mode: int8 | fp16
m = onnx.load(src); g = m.graph
users = {}
for n in g.node:
    for k, i in enumerate(n.input): users.setdefault(i, []).append((n, k))
new_inits, new_nodes = [], []
for init in list(g.initializer):
    w = numpy_helper.to_array(init)
    if w.dtype != np.float32 or w.size < 1024: new_inits.append(init); continue
    ops = {n.op_type for n, _ in users.get(init.name, [])}
    name = init.name
    if mode == 'fp16':
        new_inits.append(numpy_helper.from_array(w.astype(np.float16), name + '_h'))
        new_nodes.append(helper.make_node('Cast', [name + '_h'], [name], to=TensorProto.FLOAT))
        continue
    axis = 1 if ops == {'MatMul'} and w.ndim == 2 else 0
    red = tuple(a for a in range(w.ndim) if a != axis)
    s = np.abs(w).max(axis=red, keepdims=True) / 127.0
    s[s == 0] = 1.0
    q = np.clip(np.round(w / s), -127, 127).astype(np.int8)
    new_inits += [numpy_helper.from_array(q, name + '_q'), numpy_helper.from_array(s.astype(np.float32), name + '_s')]
    new_nodes += [helper.make_node('Cast', [name + '_q'], [name + '_c'], to=TensorProto.FLOAT),
                  helper.make_node('Mul', [name + '_c', name + '_s'], [name])]
del g.initializer[:]; g.initializer.extend(new_inits)
nodes = new_nodes + list(g.node); del g.node[:]; g.node.extend(nodes)
onnx.checker.check_model(m)
onnx.save(m, dst)
