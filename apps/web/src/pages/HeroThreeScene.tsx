import { useEffect, useRef } from "react";

interface HeroThreeSceneProps {
  /** Active workflow stage: 0 = To do, 1 = In progress, 2 = Done */
  stage: number;
  /** Normalized pointer offset (-1..1) from parent container */
  pointer?: { x: number; y: number };
}

const STAGE_PALETTE = [
  { core: 0x66b2ff, wire: 0x93c5fd, accent: 0x38bdf8, speed: 0.35 },
  { core: 0x38bdf8, wire: 0xfbbf24, accent: 0x60a5fa, speed: 0.72 },
  { core: 0x10b981, wire: 0x6ee7b7, accent: 0x34d399, speed: 0.48 },
] as const;

/**
 * Interactive WebGL Three.js forge constellation rendered inside the hero card.
 * Dynamically imports Three.js on the client so SSR prerendering and non-WebGL
 * environments remain lightweight and error-free.
 */
export function HeroThreeScene({ stage, pointer }: HeroThreeSceneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef(stage);
  const pointerRef = useRef(pointer ?? { x: 0, y: 0 });
  const burstRef = useRef(0);

  useEffect(() => {
    if (stageRef.current !== stage) {
      stageRef.current = stage;
      burstRef.current = 1;
    }
  }, [stage]);

  useEffect(() => {
    if (pointer) {
      pointerRef.current = pointer;
    }
  }, [pointer]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof window === "undefined") return;

    let cancelled = false;
    let frameId = 0;
    let cleanupFn: (() => void) | undefined;

    void (async () => {
      try {
        const THREE = await import("three");
        if (cancelled || !container) return;

        const width = container.clientWidth || 480;
        const height = container.clientHeight || 360;

        const renderer = new THREE.WebGLRenderer({
          antialias: true,
          alpha: true,
          powerPreference: "high-performance",
        });
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height, false);
        renderer.domElement.style.width = "100%";
        renderer.domElement.style.height = "100%";
        renderer.domElement.style.display = "block";
        container.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
        camera.position.set(0, 0.15, 6.2);

        const root = new THREE.Group();
        // Shift constellation slightly right/up so it frames cleanly around the workflow card
        root.position.set(0.55, 0.05, 0);
        scene.add(root);

        // Lighting
        const ambient = new THREE.AmbientLight(0xffffff, 0.75);
        scene.add(ambient);
        const keyLight = new THREE.PointLight(0x66b2ff, 22, 18);
        keyLight.position.set(3.5, 3, 4);
        scene.add(keyLight);
        const rimLight = new THREE.PointLight(0x38bdf8, 14, 16);
        rimLight.position.set(-3.5, -2.5, 2.5);
        scene.add(rimLight);

        // Central Rust-core icosahedron + crisp wireframe edges
        const coreGeo = new THREE.IcosahedronGeometry(1.05, 0);
        const coreMat = new THREE.MeshStandardMaterial({
          color: STAGE_PALETTE[0].core,
          roughness: 0.25,
          metalness: 0.65,
          transparent: true,
          opacity: 0.28,
        });
        const coreMesh = new THREE.Mesh(coreGeo, coreMat);
        root.add(coreMesh);

        const edgesGeo = new THREE.EdgesGeometry(coreGeo);
        const edgesMat = new THREE.LineBasicMaterial({
          color: STAGE_PALETTE[0].wire,
          transparent: true,
          opacity: 0.72,
        });
        const coreWire = new THREE.LineSegments(edgesGeo, edgesMat);
        coreMesh.add(coreWire);

        // Orbital rings
        const ring1Geo = new THREE.TorusGeometry(1.85, 0.014, 12, 84);
        const ring1Mat = new THREE.MeshBasicMaterial({
          color: STAGE_PALETTE[0].wire,
          transparent: true,
          opacity: 0.35,
        });
        const ring1 = new THREE.Mesh(ring1Geo, ring1Mat);
        ring1.rotation.set(Math.PI * 0.36, Math.PI * 0.14, 0);
        root.add(ring1);

        const ring2Geo = new THREE.TorusGeometry(2.35, 0.01, 12, 96);
        const ring2Mat = new THREE.MeshBasicMaterial({
          color: STAGE_PALETTE[0].accent,
          transparent: true,
          opacity: 0.24,
        });
        const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
        ring2.rotation.set(-Math.PI * 0.28, Math.PI * 0.24, 0);
        root.add(ring2);

        // Orbiting Forge+ satellite nodes (Boards, Git, PR+AI, CI, OCI)
        const nodeGeo = new THREE.OctahedronGeometry(0.13, 0);
        const nodeMat = new THREE.MeshStandardMaterial({
          color: STAGE_PALETTE[0].accent,
          emissive: STAGE_PALETTE[0].core,
          emissiveIntensity: 0.55,
          roughness: 0.2,
          metalness: 0.5,
        });
        const satellites: Array<{ mesh: InstanceType<typeof THREE.Mesh>; radius: number; phase: number; tilt: number }> = [];
        for (let i = 0; i < 5; i++) {
          const mesh = new THREE.Mesh(nodeGeo, nodeMat);
          const radius = i % 2 === 0 ? 1.85 : 2.35;
          const phase = (i * Math.PI * 2) / 5;
          const tilt = i % 2 === 0 ? 0.55 : -0.45;
          root.add(mesh);
          satellites.push({ mesh, radius, phase, tilt });
        }

        // Dynamic spoke lines from core to satellites
        const spokePositions = new Float32Array(satellites.length * 2 * 3);
        const spokeGeo = new THREE.BufferGeometry();
        spokeGeo.setAttribute("position", new THREE.BufferAttribute(spokePositions, 3));
        const spokeMat = new THREE.LineBasicMaterial({
          color: STAGE_PALETTE[0].wire,
          transparent: true,
          opacity: 0.28,
        });
        const spokes = new THREE.LineSegments(spokeGeo, spokeMat);
        root.add(spokes);

        // Ambient particle field
        const particleCount = 120;
        const particlePositions = new Float32Array(particleCount * 3);
        for (let i = 0; i < particleCount; i++) {
          particlePositions[i * 3] = (Math.random() - 0.5) * 9.5;
          particlePositions[i * 3 + 1] = (Math.random() - 0.5) * 6.5;
          particlePositions[i * 3 + 2] = (Math.random() - 0.5) * 4.5 - 1.0;
        }
        const particleGeo = new THREE.BufferGeometry();
        particleGeo.setAttribute("position", new THREE.BufferAttribute(particlePositions, 3));
        const particleMat = new THREE.PointsMaterial({
          color: 0x93c5fd,
          size: 0.032,
          transparent: true,
          opacity: 0.45,
        });
        const particles = new THREE.Points(particleGeo, particleMat);
        scene.add(particles);

        const targetCoreColor = new THREE.Color();
        const targetWireColor = new THREE.Color();
        const targetAccentColor = new THREE.Color();

        const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
        let elapsed = 0;
        let lastTime = performance.now();

        const updateScene = (dt: number) => {
          const palette = STAGE_PALETTE[stageRef.current] ?? STAGE_PALETTE[0];
          burstRef.current = Math.max(0, burstRef.current - dt * 2.2);
          const speedMultiplier = palette.speed + burstRef.current * 1.4;
          elapsed += dt * speedMultiplier;

          targetCoreColor.setHex(palette.core);
          targetWireColor.setHex(palette.wire);
          targetAccentColor.setHex(palette.accent);

          coreMat.color.lerp(targetCoreColor, 0.08);
          edgesMat.color.lerp(targetWireColor, 0.08);
          ring1Mat.color.lerp(targetWireColor, 0.08);
          ring2Mat.color.lerp(targetAccentColor, 0.08);
          nodeMat.color.lerp(targetAccentColor, 0.08);
          nodeMat.emissive.lerp(targetCoreColor, 0.08);
          spokeMat.color.lerp(targetWireColor, 0.08);
          keyLight.color.lerp(targetCoreColor, 0.08);

          const pulse = 1 + Math.sin(elapsed * 2.4) * 0.035 + burstRef.current * 0.14;
          coreMesh.scale.setScalar(pulse);
          coreMesh.rotation.y = elapsed * 0.65;
          coreMesh.rotation.x = Math.sin(elapsed * 0.4) * 0.28;

          ring1.rotation.z = elapsed * 0.35;
          ring2.rotation.z = -elapsed * 0.25;

          const spokeAttr = spokeGeo.getAttribute("position") as InstanceType<typeof THREE.BufferAttribute>;
          satellites.forEach((sat, idx) => {
            const angle = elapsed * 0.7 + sat.phase;
            const x = Math.cos(angle) * sat.radius;
            const y = Math.sin(angle) * sat.radius * Math.sin(sat.tilt);
            const z = Math.sin(angle) * sat.radius * Math.cos(sat.tilt);
            sat.mesh.position.set(x, y, z);
            sat.mesh.rotation.y = elapsed * 1.5 + idx;
            sat.mesh.rotation.x = elapsed * 0.9;
            spokeAttr.setXYZ(idx * 2, 0, 0, 0);
            spokeAttr.setXYZ(idx * 2 + 1, x, y, z);
          });
          spokeAttr.needsUpdate = true;

          particles.rotation.y = elapsed * 0.04;

          // Smooth pointer parallax
          const targetRotY = pointerRef.current.x * 0.28;
          const targetRotX = -pointerRef.current.y * 0.2;
          root.rotation.y += (targetRotY - root.rotation.y) * 0.06;
          root.rotation.x += (targetRotX - root.rotation.x) * 0.06;

          renderer.render(scene, camera);
        };

        const renderFrame = (now: number) => {
          if (cancelled) return;
          const dt = Math.min((now - lastTime) / 1000, 0.05);
          lastTime = now;
          if (!document.hidden) {
            updateScene(dt);
          }
          if (!reduceMotion) {
            frameId = window.requestAnimationFrame(renderFrame);
          }
        };

        updateScene(0.016);
        if (!reduceMotion) {
          frameId = window.requestAnimationFrame(renderFrame);
        }

        const observer = new ResizeObserver((entries) => {
          const entry = entries[0];
          if (!entry || cancelled) return;
          const nextW = Math.max(1, Math.round(entry.contentRect.width));
          const nextH = Math.max(1, Math.round(entry.contentRect.height));
          camera.aspect = nextW / nextH;
          camera.updateProjectionMatrix();
          renderer.setSize(nextW, nextH, false);
          if (reduceMotion) updateScene(0);
        });
        observer.observe(container);

        cleanupFn = () => {
          observer.disconnect();
          window.cancelAnimationFrame(frameId);
          coreGeo.dispose();
          coreMat.dispose();
          edgesGeo.dispose();
          edgesMat.dispose();
          ring1Geo.dispose();
          ring1Mat.dispose();
          ring2Geo.dispose();
          ring2Mat.dispose();
          nodeGeo.dispose();
          nodeMat.dispose();
          spokeGeo.dispose();
          spokeMat.dispose();
          particleGeo.dispose();
          particleMat.dispose();
          renderer.dispose();
          if (renderer.domElement.parentNode === container) {
            container.removeChild(renderer.domElement);
          }
        };
      } catch {
        // Gracefully fall back to the CSS blueprint surface when WebGL is unavailable.
      }
    })();

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(frameId);
      cleanupFn?.();
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="release-three-canvas"
    />
  );
}
