// bb-plugin-model-viewer frontend: an orbitable 3D viewer for STL, 3MF and OBJ files in BB's file panel.
import { useCallback, useEffect, useRef, useState } from "react";
import { definePluginApp, useRpc, type PluginFileOpenerProps } from "@get-bb/plugin-sdk/app";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";
import type { ModelSource, rpcContract } from "./server.ts";

const EXTENSIONS = ["stl", "3mf", "obj"];

type Stats = { size: THREE.Vector3; triangles: number };
type Scene = { fit(): void; setWireframe(on: boolean): void; setGrid(on: boolean): void; dispose(): void };

const meshes = (root: THREE.Object3D) => {
  const found: THREE.Mesh[] = [];
  root.traverse((child) => child instanceof THREE.Mesh && found.push(child));
  return found;
};

function parse(name: string, data: ArrayBuffer): THREE.Object3D {
  const extension = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (extension === "stl") {
    const material = new THREE.MeshStandardMaterial({ color: 0x9aa7b8, metalness: 0.1, roughness: 0.55, side: THREE.DoubleSide });
    return new THREE.Mesh(new STLLoader().parse(data), material);
  }
  if (extension === "obj") return new OBJLoader().parse(new TextDecoder().decode(data));
  return new ThreeMFLoader().parse(data);
}

/** Z-up (the 3D-printing convention): model centred on the origin, resting on the grid. */
function buildScene(host: HTMLElement, model: THREE.Object3D, onStats: (stats: Stats) => void): Scene {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  renderer.domElement.style.display = "block";

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  camera.up.set(0, 0, 1);
  scene.add(camera, new THREE.HemisphereLight(0xffffff, 0x555566, 1.4));
  const headlight = new THREE.DirectionalLight(0xffffff, 2);
  camera.add(headlight);

  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  model.position.sub(new THREE.Vector3(center.x, center.y, box.min.z));
  scene.add(model);
  const radius = Math.max(size.x, size.y, size.z) || 1;

  const grid = new THREE.GridHelper(radius * 2.4, 24, 0x888888, 0x555555);
  grid.rotation.x = Math.PI / 2;
  scene.add(grid);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const fit = () => {
    const target = new THREE.Vector3(0, 0, size.z / 2);
    camera.position.copy(target).add(new THREE.Vector3(1, -1.25, 0.9).multiplyScalar(radius * 1.8));
    camera.near = radius / 100;
    camera.far = radius * 100;
    camera.updateProjectionMatrix();
    controls.target.copy(target);
    controls.update();
  };
  fit();

  let triangles = 0;
  for (const mesh of meshes(model)) {
    const geometry = mesh.geometry;
    triangles += (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;
  }
  onStats({ size, triangles });

  const resize = () => {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    renderer.domElement.style.width = `${width}px`;
    renderer.domElement.style.height = `${height}px`;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    fit,
    setWireframe(on) {
      for (const mesh of meshes(model)) {
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if ("wireframe" in material) material.wireframe = on;
        }
      }
    },
    setGrid(on) {
      grid.visible = on;
    },
    dispose() {
      observer.disconnect();
      renderer.setAnimationLoop(null);
      controls.dispose();
      for (const mesh of meshes(model)) {
        mesh.geometry.dispose();
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
      }
      grid.geometry.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}

const button = "rounded border border-border bg-background/80 px-2 py-1 text-xs text-foreground hover:bg-accent";

function Viewer({ url, name, onFailed }: { url: string; name: string; onFailed: (message: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [wireframe, setWireframe] = useState(false);
  const [grid, setGrid] = useState(true);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let live = true;
    setStats(null);
    fetch(url, { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .then((data) => {
        if (!live) return;
        scene.current = buildScene(element, parse(name, data), setStats);
      })
      .catch((error: unknown) => live && onFailed(error instanceof Error ? error.message : String(error)));
    return () => {
      live = false;
      scene.current?.dispose();
      scene.current = null;
    };
  }, [url, name, reload, onFailed]);

  useEffect(() => scene.current?.setWireframe(wireframe), [wireframe, stats]);
  useEffect(() => scene.current?.setGrid(grid), [grid, stats]);

  const fmt = (value: number) => (Math.round(value * 100) / 100).toString();
  return (
    <div className="relative h-full min-h-0 w-full overflow-hidden">
      <div ref={host} className="absolute inset-0" />
      {stats ? (
        <>
          <div className="absolute left-2 top-2 flex gap-1">
            <button type="button" className={button} onClick={() => scene.current?.fit()}>Fit</button>
            <button type="button" className={button} aria-pressed={wireframe} onClick={() => setWireframe(!wireframe)}>Wireframe</button>
            <button type="button" className={button} aria-pressed={grid} onClick={() => setGrid(!grid)}>Grid</button>
            <button type="button" className={button} onClick={() => setReload(reload + 1)}>Reload</button>
          </div>
          <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-background/80 px-2 py-1 text-xs text-muted-foreground">
            {fmt(stats.size.x)} × {fmt(stats.size.y)} × {fmt(stats.size.z)} · {stats.triangles.toLocaleString()} triangles · {name}
          </div>
        </>
      ) : null}
    </div>
  );
}

function PanelViewer({ path, source, Original }: PluginFileOpenerProps) {
  const rpc = useRpc<typeof rpcContract>();
  const [resolved, setResolved] = useState<{ url: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [original, setOriginal] = useState(false);
  const key = JSON.stringify([source, path]);
  const failed = useCallback((message: string) => setError(message), []);

  useEffect(() => {
    let live = true;
    setResolved(null);
    setError(null);
    const modelSource: ModelSource = {
      kind: source.kind,
      threadId: source.threadId,
      environmentId: source.environmentId,
      projectId: source.projectId,
      hostId: source.experimental_hostId ?? null,
    };
    rpc.call("resolve", { source: modelSource, path }).then(
      (result) => live && setResolved(result),
      (cause: unknown) => live && setError(cause instanceof Error ? cause.message : String(cause)),
    );
    return () => {
      live = false;
    };
    // `key` stands for source and path, which callers rebuild on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rpc, key]);

  if (original) return <Original />;
  if (error) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        Could not show {path}: {error}{" "}
        <button type="button" className="underline" onClick={() => setOriginal(true)}>Use BB's preview</button>
      </div>
    );
  }
  if (!resolved) return <div className="p-4 text-sm text-muted-foreground">Loading…</div>;
  return <Viewer url={resolved.url} name={resolved.name} onFailed={failed} />;
}

export default definePluginApp((app) => {
  app.slots.fileOpener({ id: "model", title: "3D model viewer", extensions: EXTENSIONS, component: PanelViewer });
});
