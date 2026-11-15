# Model Viewer

A BB plugin that opens STL, 3MF and OBJ files in the side panel with orbit, zoom, wireframe and dimensions.

- Registers a file opener for `stl`, `3mf` and `obj` (change it per file under *Open with*, or per extension in Settings → Files).
- three.js renders in the browser; the server only resolves BB's file URL for the open file.

## Develop

```sh
npm install --include=dev
npx tsc --noEmit
bb plugin build
bb plugin install .
```

## License

MIT. File-URL resolution follows [bb-plugin-media-viewer](https://github.com/dhiyaancnirmal/bb-plugin-media-viewer) (MIT).
