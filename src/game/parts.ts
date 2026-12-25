import { BufferAttribute, Color, Matrix4, type BufferGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const rgb = (hex: number) => new Color(hex)

/** Shapes joined into one, each with a color of its own. */
export class Parts {
  private readonly list: BufferGeometry[] = []

  add(geo: BufferGeometry, color: Color | number, place?: Matrix4): this {
    const bare = geo.index ? geo.toNonIndexed() : geo
    if (place) bare.applyMatrix4(place)
    const n = bare.getAttribute('position').count
    const paint = new Float32Array(n * 3)
    const c = typeof color === 'number' ? rgb(color) : color
    for (let i = 0; i < n; i++) c.toArray(paint, i * 3)
    bare.setAttribute('color', new BufferAttribute(paint, 3))
    bare.deleteAttribute('uv')
    this.list.push(bare)
    return this
  }

  geometry(): BufferGeometry {
    return mergeGeometries(this.list)
  }
}
