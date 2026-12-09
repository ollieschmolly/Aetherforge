import * as THREE from 'three';

/**
 * First-Person Arcane Wizard Staff viewmodel attached to the PerspectiveCamera.
 * Features carved hardwood shaft, brass-gold filigree rings, cradle prongs,
 * and a levitating spell-tinted crystal that flares and recoils on spell casts.
 */
export class WizardStaffViewmodel {
  public readonly group: THREE.Group;
  private readonly crystal: THREE.Mesh;
  private readonly crystalHalo: THREE.Mesh;
  private readonly runeRing: THREE.Mesh;
  private readonly crystalMat: THREE.MeshStandardMaterial;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private castRecoil = 0;
  private swayX = 0;
  private swayY = 0;
  private readonly basePos = new THREE.Vector3(0.44, -0.36, -0.78);
  private readonly baseRot = new THREE.Euler(0.18, -0.22, 0.08);

  constructor(woodBump?: THREE.Texture) {
    this.group = new THREE.Group();
    this.group.position.copy(this.basePos);
    this.group.rotation.copy(this.baseRot);
    this.group.visible = false;

    const woodMat = new THREE.MeshStandardMaterial({
      color: 0x4b3322,
      roughness: 0.84,
      metalness: 0.06,
      bumpMap: woodBump ?? null,
      bumpScale: 0.06,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd9b15f,
      roughness: 0.34,
      metalness: 0.72,
    });
    this.crystalMat = new THREE.MeshStandardMaterial({
      color: 0xffa64d,
      emissive: 0xff6b24,
      emissiveIntensity: 1.85,
      roughness: 0.16,
      metalness: 0.1,
    });
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xff6b24,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    this.materials.push(woodMat, goldMat, this.crystalMat, this.haloMat);

    // Lower + upper tapered gnarled staff shaft
    const shaftGeo = new THREE.CylinderGeometry(0.026, 0.036, 0.96, 7);
    this.geometries.push(shaftGeo);
    const shaft = new THREE.Mesh(shaftGeo, woodMat);
    shaft.position.set(0, -0.22, 0);
    this.group.add(shaft);

    // Ornate gold binding collars
    const collarGeo1 = new THREE.CylinderGeometry(0.036, 0.034, 0.06, 8);
    const collarGeo2 = new THREE.CylinderGeometry(0.044, 0.032, 0.08, 8);
    this.geometries.push(collarGeo1, collarGeo2);

    const collarLower = new THREE.Mesh(collarGeo1, goldMat);
    collarLower.position.set(0, 0.08, 0);
    this.group.add(collarLower);

    const collarTop = new THREE.Mesh(collarGeo2, goldMat);
    collarTop.position.set(0, 0.27, 0);
    this.group.add(collarTop);

    // Three curved golden arcane prongs cradling the crystal
    const prongGeo = new THREE.ConeGeometry(0.016, 0.19, 5);
    this.geometries.push(prongGeo);
    for (let i = 0; i < 3; i++) {
      const ang = (i / 3) * Math.PI * 2 + 0.4;
      const prong = new THREE.Mesh(prongGeo, goldMat);
      prong.position.set(Math.cos(ang) * 0.055, 0.37, Math.sin(ang) * 0.055);
      prong.rotation.z = -Math.cos(ang) * 0.38;
      prong.rotation.x = Math.sin(ang) * 0.38;
      this.group.add(prong);
    }

    // Floating spinning octahedral spell crystal
    const crystalGeo = new THREE.OctahedronGeometry(0.072, 0);
    this.geometries.push(crystalGeo);
    this.crystal = new THREE.Mesh(crystalGeo, this.crystalMat);
    this.crystal.scale.set(0.82, 1.38, 0.82);
    this.crystal.position.set(0, 0.44, 0);
    this.group.add(this.crystal);

    // Subtle faceted crystalline aura shell around crystal (clean silhouette against bright sky)
    const haloGeo = new THREE.OctahedronGeometry(0.088, 0);
    this.geometries.push(haloGeo);
    this.crystalHalo = new THREE.Mesh(haloGeo, this.haloMat);
    this.crystalHalo.scale.set(0.84, 1.38, 0.84);
    this.crystalHalo.position.copy(this.crystal.position);
    this.group.add(this.crystalHalo);

    // Delicate orbiting gold rune torus around crystal
    const ringGeo = new THREE.TorusGeometry(0.095, 0.007, 6, 20);
    this.geometries.push(ringGeo);
    this.runeRing = new THREE.Mesh(ringGeo, goldMat);
    this.runeRing.position.copy(this.crystal.position);
    this.runeRing.rotation.x = Math.PI * 0.35;
    this.group.add(this.runeRing);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public setSpellColor(hex: number): void {
    this.crystalMat.emissive.setHex(hex);
    this.crystalMat.color.setHex(hex).lerp(new THREE.Color(0xffffff), 0.35);
    this.haloMat.color.setHex(hex);
  }

  public addLookSway(dx: number, dy: number): void {
    this.swayX = Math.max(-0.08, Math.min(0.08, this.swayX - dx * 0.00018));
    this.swayY = Math.max(-0.06, Math.min(0.06, this.swayY + dy * 0.00018));
  }

  public triggerCast(): void {
    this.castRecoil = 1.0;
  }

  public getTipWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    this.group.updateWorldMatrix(true, false);
    return this.crystal.getWorldPosition(out);
  }

  public update(dt: number, elapsed: number, bobPhase: number, bobAmount: number): void {
    if (!this.group.visible) return;

    const damp = 1 - Math.exp(-12 * dt);
    this.swayX *= 1 - damp;
    this.swayY *= 1 - damp;
    this.castRecoil = Math.max(0, this.castRecoil - dt * 3.4);

    // Subtle idle breathing + walking stride bob + punchy spell cast thrust
    const idleFloat = Math.sin(elapsed * 2.1) * 0.008;
    const bobX = Math.cos(bobPhase) * 0.022 * bobAmount;
    const bobY = Math.abs(Math.sin(bobPhase)) * -0.026 * bobAmount;
    const thrust = Math.sin(this.castRecoil * Math.PI);

    this.group.position.set(
      this.basePos.x + this.swayX + bobX,
      this.basePos.y + this.swayY + idleFloat + bobY + thrust * 0.075,
      this.basePos.z - thrust * 0.14
    );

    this.group.rotation.set(
      this.baseRot.x - thrust * 0.42 + this.swayY * 1.4,
      this.baseRot.y + this.swayX * 1.6,
      this.baseRot.z - bobX * 1.4
    );

    // Crystal levitation, spin, and cast flare
    this.crystal.position.y = 0.44 + Math.sin(elapsed * 3.4) * 0.016;
    this.crystal.rotation.y += dt * (1.8 + this.castRecoil * 8.0);
    this.crystalHalo.position.y = this.crystal.position.y;
    this.crystalHalo.rotation.y = this.crystal.rotation.y;
    const haloScale = 1.0 + Math.sin(elapsed * 5.0) * 0.06 + thrust * 0.35;
    this.crystalHalo.scale.set(0.84 * haloScale, 1.38 * haloScale, 0.84 * haloScale);
    this.haloMat.opacity = 0.14 + thrust * 0.28;
    this.crystalMat.emissiveIntensity = 1.7 + thrust * 2.2;

    this.runeRing.position.y = this.crystal.position.y;
    this.runeRing.rotation.z += dt * (1.4 + this.castRecoil * 6.0);
    this.runeRing.rotation.y += dt * 0.9;
  }

  public dispose(): void {
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
  }
}
