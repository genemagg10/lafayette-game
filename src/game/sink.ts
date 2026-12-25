import type { Node } from 'three/webgpu'
import { cameraPosition, cameraProjectionMatrix, float, max, positionView, positionWorld, vec4 } from 'three/tsl'

/**
 * Clip position for ground that streets, paths and floors are laid on. It is drawn where it is, but
 * its depth is that of ground a little lower, so whatever lies in it or just under it wins. Nothing
 * has to be cut out of the hills or lifted off them, and no paving flickers. The coarser the ground
 * gets with distance, the more it gives way.
 */
export function sunk(normal: Node<'vec3'>, by = 0.3) {
  const plain = cameraProjectionMatrix.mul(positionView)
  const off = cameraPosition.sub(positionWorld)
  const depth = float(by).add(off.length().sub(140).max(0).mul(0.0028))
  // How far the camera is above the slope this point lies on, measured straight down.
  const above = off.dot(normal).div(normal.y)
  const push = depth.div(max(above, 0.12)).mul(above.greaterThan(0).select(float(1), float(0)))
  const bias = (cameraProjectionMatrix as unknown as { element: (i: number) => Node<'vec4'> }).element(3).z
  return vec4(plain.xy, plain.z.sub(bias.mul(push.div(push.add(1)))), plain.w)
}
