# Disease models

The app loads its disease models from this folder:

```
models/
  classification/  model.onnx, model.pt, ood.npz, metadata.json, classes.json, preprocessing.json, thresholds.json, evaluation.json
  detection/       best.pt, best.onnx, metadata.json, ...
  segmentation/    hf/ (used on a graphics card), model.onnx (used on a CPU), metadata.json, ...
  fusion/          fusion_rules.json
```

Without them, the scan page says "No trained model is installed". `GET /api/v1/models` shows the state of each model.
