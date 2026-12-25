import * as THREE from 'three'

interface Goose {
  mesh: THREE.Group
  slot: number
}

/**
 * A dusk V of Canada geese, the backyard photo over Lafayette.
 * They only fly when the sun is low. Day birds stay with traffic.
 */
export class Wildlife {
  private readonly flock = new THREE.Group()
  private readonly geese: Goose[] = []
  private travel = 0
  private honkAt = 0
  onHonk: (() => void) | null = null

  constructor(scene: THREE.Object3D) {
    this.flock.name = 'geese'
    this.flock.visible = false
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.7 })
    const wingMat = new THREE.MeshStandardMaterial({ color: 0x1a1614, roughness: 0.65, side: THREE.DoubleSide })
    for (let i = 0; i < 11; i++) {
      const mesh = new THREE.Group()
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.28, 7, 6), bodyMat)
      body.scale.set(1.5, 0.7, 0.7)
      const wingL = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.28), wingMat)
      wingL.position.set(0, 0.05, 0.42)
      const wingR = wingL.clone()
      wingR.position.z = -0.42
      mesh.add(body, wingL, wingR)
      this.flock.add(mesh)
      this.geese.push({ mesh, slot: i })
    }
    scene.add(this.flock)
  }

  update(dt: number, time: number, sunAlt: number, origin: { x: number; z: number }): void {
    const dusk = sunAlt < 0.22 && sunAlt > -0.12
    this.flock.visible = dusk
    if (!dusk) return
    this.travel += dt * 9.5
    const span = 520
    const t = ((this.travel % span) + span) % span
    const leadX = origin.x - 180 + t
    const leadZ = origin.z - 40 + Math.sin(time * 0.15) * 18
    const leadY = 78 + Math.sin(time * 0.4) * 2.2
    this.geese.forEach((goose, i) => {
      const rank = Math.ceil(i / 2)
      const side = i === 0 ? 0 : i % 2 === 0 ? 1 : -1
      const flap = Math.sin(time * 9 + i * 0.4) * 0.45
      goose.mesh.position.set(leadX - rank * 3.4, leadY - rank * 0.35, leadZ + side * rank * 2.6)
      goose.mesh.rotation.y = Math.PI / 2
      const wingL = goose.mesh.children[1]
      const wingR = goose.mesh.children[2]
      if (wingL) wingL.rotation.x = flap
      if (wingR) wingR.rotation.x = -flap
    })
    this.honkAt -= dt
    if (this.honkAt <= 0) {
      this.honkAt = 7 + (time % 5)
      this.onHonk?.()
    }
  }
}
