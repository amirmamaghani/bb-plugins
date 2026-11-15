## What you get

Click a `.stl`, `.3mf` or `.obj` file in a thread and it opens in the side panel as a 3D model you can orbit, pan and zoom. The model rests on a grid in the Z-up orientation 3D printers use, and a line at the bottom shows its width, depth and height with the triangle count.

## Controls

- **Drag** to orbit, **right-drag** or **Shift-drag** to pan, **scroll** or pinch to zoom.
- **Fit** returns to the default view, **Wireframe** shows the mesh, **Grid** hides the floor grid.
- **Reload** reads the file again, so a model an agent just regenerated shows its new geometry.

## How it works

The viewer fetches the file through BB's own file endpoint and parses it in the browser with three.js. It reads workspace, host and thread-storage files, including those on another connected machine. Nothing is sent to an outside service.

## Requirements and limits

The browser needs WebGL2. Dimensions are shown in the file's own units, which are millimetres for most print files. The viewer shows geometry and the colours stored in the file, and it does not slice, repair or edit models. Very large meshes, in the millions of triangles, load slowly.
