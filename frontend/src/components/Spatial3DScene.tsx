"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { NodeExecutionStatus, WIRNodeDef } from "@/lib/wirData";

export type SceneCameraPreset = "orbit" | "flythrough" | "blueprint";

interface Spatial3DSceneProps {
  nodes: WIRNodeDef[];
  edges: Array<{ from: string; to: string }>;
  selectedNodeId: string;
  onSelectNode: (node: WIRNodeDef) => void;
  nodeStatuses: Record<string, NodeExecutionStatus>;
  cameraPreset: SceneCameraPreset;
}

const STATUS_COLORS: Record<NodeExecutionStatus, number> = {
  idle: 0x38bdf8,
  active: 0x7c9cff,
  verified: 0x10b981,
  failed: 0xfb7185,
  blocked: 0x334155,
};

const PRESETS: Record<SceneCameraPreset, { pos: [number, number, number]; target: [number, number, number] }> = {
  orbit: { pos: [0, 11, 22], target: [0, 1.5, 0] },
  flythrough: { pos: [-14, 5.2, 12.5], target: [3, 2, -0.5] },
  blueprint: { pos: [0, 27, 0.2], target: [0, 0, 0] },
};

function nodePosition(idx: number, total: number): THREE.Vector3 {
  const t = total <= 1 ? 0 : idx / (total - 1);
  return new THREE.Vector3((t - 0.5) * 20, 1.7 + Math.sin(t * Math.PI) * 1.3, Math.sin(t * Math.PI * 1.35) * 3.4);
}

export function Spatial3DScene({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  nodeStatuses,
  cameraPreset,
}: Spatial3DSceneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const selectedRef = useRef(selectedNodeId);
  const statusRef = useRef(nodeStatuses);
  const selectCbRef = useRef(onSelectNode);
  const camGoal = useRef(new THREE.Vector3(...PRESETS.orbit.pos));
  const tgtGoal = useRef(new THREE.Vector3(...PRESETS.orbit.target));
  const lerping = useRef(false);

  useEffect(() => {
    selectedRef.current = selectedNodeId;
  }, [selectedNodeId]);
  useEffect(() => {
    statusRef.current = nodeStatuses;
  }, [nodeStatuses]);
  useEffect(() => {
    selectCbRef.current = onSelectNode;
  }, [onSelectNode]);

  useEffect(() => {
    const p = PRESETS[cameraPreset];
    camGoal.current.set(...p.pos);
    tgtGoal.current.set(...p.target);
    lerping.current = true;
  }, [cameraPreset]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const w = el.clientWidth || window.innerWidth;
    const h = el.clientHeight || window.innerHeight;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050811);
    scene.fog = new THREE.FogExp2(0x050811, 0.021);

    const camera = new THREE.PerspectiveCamera(44, w / h, 0.1, 180);
    camera.position.set(...PRESETS.orbit.pos);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      setWebglFailed(true);
      return;
    }
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    el.appendChild(renderer.domElement);

    const labels = new CSS2DRenderer();
    labels.setSize(w, h);
    Object.assign(labels.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    el.appendChild(labels.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 7;
    controls.maxDistance = 42;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.target.set(...PRESETS.orbit.target);
    controls.addEventListener("start", () => {
      lerping.current = false;
    });

    // Studio multi-point lighting
    scene.add(new THREE.AmbientLight(0x94a3b8, 0.55));
    [
      { color: 0x38bdf8, x: -10, y: 14, z: 10, intensity: 85 },
      { color: 0x10b981, x: 12, y: 10, z: 8, intensity: 65 },
      { color: 0x6366f1, x: 0, y: 12, z: -16, intensity: 75 },
    ].forEach(({ color, x, y, z, intensity }) => {
      const pt = new THREE.PointLight(color, intensity, 65, 1.5);
      pt.position.set(x, y, z);
      scene.add(pt);
    });

    // Reflective spatial grid floor
    scene.add(new THREE.GridHelper(90, 45, 0x1e293b, 0x0f172a));
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(120, 120),
      new THREE.MeshStandardMaterial({ color: 0x070b14, roughness: 0.25, metalness: 0.85 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.04;
    scene.add(floor);

    // Ambient particle dust field
    const dustPos = new Float32Array(300 * 3);
    for (let i = 0; i < 300; i += 1) {
      dustPos[i * 3] = (Math.random() - 0.5) * 60;
      dustPos[i * 3 + 1] = Math.random() * 16 + 0.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 38;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute("position", new THREE.BufferAttribute(dustPos, 3));
    const dust = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({ color: 0x7c9cff, size: 0.08, transparent: true, opacity: 0.42 })
    );
    scene.add(dust);

    // 7 beveled obsidian-and-glass monolith pedestals
    const positions = new Map<string, THREE.Vector3>();
    const pickables: THREE.Mesh[] = [];
    const visuals = new Map<
      string,
      {
        coreMat: THREE.MeshPhysicalMaterial;
        ringMat: THREE.MeshBasicMaterial;
        ring: THREE.Mesh;
        pillarMat: THREE.MeshBasicMaterial;
        pulse: THREE.Mesh;
        pulseMat: THREE.MeshBasicMaterial;
        group: THREE.Group;
        pos: THREE.Vector3;
      }
    >();

    nodes.forEach((node, idx) => {
      const pos = nodePosition(idx, nodes.length);
      positions.set(node.node_id, pos);
      const group = new THREE.Group();
      group.position.copy(pos);

      const pedestal = new THREE.Mesh(
        new THREE.CylinderGeometry(1.1, 1.35, 0.28, 6),
        new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.3, metalness: 0.9 })
      );
      pedestal.position.y = -0.85;
      group.add(pedestal);

      const coreMat = new THREE.MeshPhysicalMaterial({
        color: 0x1e293b,
        emissive: STATUS_COLORS.idle,
        emissiveIntensity: 0.35,
        roughness: 0.14,
        metalness: 0.25,
        transparent: true,
        opacity: 0.9,
      });
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.8, 0), coreMat);
      core.userData = { node };
      pickables.push(core);
      group.add(core);

      const ringMat = new THREE.MeshBasicMaterial({ color: STATUS_COLORS.idle, transparent: true, opacity: 0.78 });
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.22, 0.035, 16, 64), ringMat);
      ring.rotation.x = Math.PI / 2;
      group.add(ring);

      const pulseMat = new THREE.MeshBasicMaterial({ color: STATUS_COLORS.verified, transparent: true, opacity: 0 });
      const pulse = new THREE.Mesh(new THREE.RingGeometry(1.25, 1.42, 48), pulseMat);
      pulse.rotation.x = -Math.PI / 2;
      pulse.position.y = -0.8;
      group.add(pulse);

      const pillarMat = new THREE.MeshBasicMaterial({ color: STATUS_COLORS.idle, transparent: true, opacity: 0.2 });
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.08, pos.y + 0.04, 12), pillarMat);
      pillar.position.y = -pos.y / 2;
      group.add(pillar);

      const lblDiv = document.createElement("div");
      lblDiv.className =
        "rounded-md border border-white/15 bg-slate-950/75 px-2 py-0.5 font-mono text-[10px] text-slate-100 backdrop-blur-md shadow-lg whitespace-nowrap";
      lblDiv.textContent = `0${idx + 1} ${node.shortLabel}`;
      const lbl = new CSS2DObject(lblDiv);
      lbl.position.set(0, 1.48, 0);
      group.add(lbl);

      scene.add(group);
      visuals.set(node.node_id, { coreMat, ringMat, ring, pillarMat, pulse, pulseMat, group, pos });
    });

    // Volumetric TubeGeometry conduits + streaming data packets
    const conduits: Array<{ mat: THREE.MeshBasicMaterial; toId: string }> = [];
    const packets: Array<{ mesh: THREE.Mesh; curve: THREE.CatmullRomCurve3; offset: number; speed: number; toId: string }> = [];
    edges.forEach((edge, i) => {
      const p1 = positions.get(edge.from);
      const p2 = positions.get(edge.to);
      if (!p1 || !p2) return;
      const mid = p1.clone().lerp(p2, 0.5);
      mid.y += 0.9;
      const curve = new THREE.CatmullRomCurve3([p1, mid, p2]);
      const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.34 });
      scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.04, 8, false), mat));
      conduits.push({ mat, toId: edge.to });

      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 10, 10),
        new THREE.MeshBasicMaterial({ color: 0x64e8d5 })
      );
      scene.add(mesh);
      packets.push({ mesh, curve, offset: (i * 0.19) % 1, speed: 0.28 + (i % 3) * 0.05, toId: edge.to });
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const onClick = (e: MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects(pickables, false)[0];
      if (!hit) return;
      const node = hit.object.userData.node as WIRNodeDef;
      selectCbRef.current(node);
      const pos = positions.get(node.node_id);
      if (pos) {
        tgtGoal.current.copy(pos);
        camGoal.current.set(pos.x, pos.y + 4.4, pos.z + 9.5);
        lerping.current = true;
      }
    };
    renderer.domElement.addEventListener("click", onClick);

    const onResize = () => {
      const nw = el.clientWidth || window.innerWidth;
      const nh = el.clientHeight || window.innerHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
      labels.setSize(nw, nh);
    };
    window.addEventListener("resize", onResize);

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const clock = new THREE.Clock();
    let raf = 0;

    const tick = () => {
      raf = requestAnimationFrame(tick);
      const t = reducedMotion ? 0 : clock.getElapsedTime();

      if (lerping.current) {
        camera.position.lerp(camGoal.current, 0.05);
        controls.target.lerp(tgtGoal.current, 0.05);
        if (camera.position.distanceTo(camGoal.current) < 0.08) lerping.current = false;
      }
      controls.update();
      dust.rotation.y = t * 0.015;

      const statuses = statusRef.current;
      const selId = selectedRef.current;
      visuals.forEach((v, id) => {
        const st: NodeExecutionStatus = statuses[id] || "idle";
        const hex = STATUS_COLORS[st];
        v.coreMat.emissive.setHex(hex);
        v.ringMat.color.setHex(hex);
        v.pillarMat.color.setHex(hex);
        v.group.position.y = v.pos.y + Math.sin(t * 1.3 + v.pos.x * 0.45) * 0.13;
        v.ring.rotation.z = t * (st === "active" ? 2.4 : st === "failed" ? 3.4 : 0.45);
        v.coreMat.emissiveIntensity =
          st === "failed"
            ? 0.85 + Math.sin(t * 10) * 0.45
            : st === "active"
            ? 0.78 + Math.sin(t * 5) * 0.25
            : id === selId
            ? 0.72
            : st === "verified"
            ? 0.62
            : st === "blocked"
            ? 0.08
            : 0.35;

        if (st === "verified" || st === "failed") {
          const phase = (t * (st === "failed" ? 1.6 : 0.9)) % 1;
          v.pulse.scale.setScalar(1 + phase * 1.35);
          v.pulseMat.color.setHex(hex);
          v.pulseMat.opacity = (1 - phase) * 0.65;
        } else {
          v.pulseMat.opacity = 0;
        }
      });

      conduits.forEach(({ mat, toId }) => {
        const st = statuses[toId] || "idle";
        mat.color.setHex(STATUS_COLORS[st]);
        mat.opacity = st === "blocked" ? 0.1 : st === "active" || st === "verified" ? 0.72 : 0.32;
      });
      packets.forEach((p) => {
        const st = statuses[p.toId] || "idle";
        const spd = st === "active" ? 2.4 : st === "verified" ? 1.45 : st === "blocked" ? 0 : 1;
        p.curve.getPointAt((t * p.speed * spd + p.offset) % 1, p.mesh.position);
        (p.mesh.material as THREE.MeshBasicMaterial).color.setHex(
          st === "failed" ? 0xfb7185 : st === "verified" ? 0x34d399 : 0x64e8d5
        );
        p.mesh.visible = st !== "blocked";
      });

      renderer.render(scene, camera);
      labels.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      renderer.domElement.removeEventListener("click", onClick);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === el) el.removeChild(renderer.domElement);
      if (labels.domElement.parentNode === el) el.removeChild(labels.domElement);
    };
  }, [nodes, edges]);

  if (webglFailed) {
    return (
      <div className="spatial-grid fixed inset-0 z-0 flex items-center justify-center bg-[#050811] text-xs text-slate-400">
        WebGL unavailable — interactive HUD controls remain active.
      </div>
    );
  }

  return <div ref={hostRef} className="fixed inset-0 z-0 h-screen w-screen overflow-hidden bg-[#050811]" />;
}
