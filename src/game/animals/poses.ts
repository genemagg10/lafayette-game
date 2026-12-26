import { Paw } from './beasts.ts'
import { Wing } from './birds.ts'

/** The numbers of one animal's pose. */
export type Pose = Float32Array

const wave = (t: number) => Math.sin(t * Math.PI * 2)
/** 0 up to 1 and back, between two moments of a turn. */
const bump = (t: number, from: number, to: number) => (t < from || t > to ? 0 : 0.5 - 0.5 * Math.cos(((t - from) / (to - from)) * Math.PI * 2))
/** Where a leg is, 1 ahead to -1 behind, and how far it is lifted. `down` is the part of the turn it stands on. */
function stepping(t: number, down: number): [swing: number, lift: number] {
  if (t < down) return [1 - (t / down) * 2, 0]
  const u = (t - down) / (1 - down)
  return [-Math.cos(u * Math.PI), Math.sin(u * Math.PI)]
}

/** On its feet with the wings shut. */
export function settle(pose: Pose): void {
  pose.fill(0)
  pose[Wing.fold] = pose[Wing.legs] = pose[Wing.puff] = 1
}

/** On four legs, standing. */
export function crouch(pose: Pose): void {
  pose.fill(0)
}

/**
 * A bird walking. `step` counts whole strides. The head goes with the bird in jerks: it is held
 * still over the ground while the body comes up under it, then thrown forward.
 */
export function strut(pose: Pose, step: number, much: number): void {
  for (const [side, leg, foot] of [[0, Wing.legL, Wing.footL], [0.5, Wing.legR, Wing.footR]] as const) {
    const [swing, lift] = stepping((step + side) % 1, 0.62)
    pose[leg] += (swing * 0.5 + lift * 0.35) * much
    pose[foot] += (-swing * 0.16 - lift * 0.95) * much
  }
  const beat = (step * 2) % 1
  const thrown = beat < 0.35 ? beat / 0.35 : 1 - (beat - 0.35) / 0.65
  pose[Wing.neck] += (thrown - 0.5) * -0.24 * much
  pose[Wing.head] += (thrown - 0.5) * 0.24 * much
}

/** Head down and pecking. `down` is how far it has gone, `deep` how far the neck has to turn. */
export function peck(pose: Pose, t: number, down: number, deep: number): void {
  const nip = bump(t % 1, 0.1, 0.45)
  pose[Wing.neck] -= (deep + nip * 0.12) * down
  pose[Wing.head] += (deep * 0.22 - nip * 0.3) * down
  pose[Wing.tail] += 0.12 * down
}

/** Wings open. `beat` counts wing beats, `much` is how hard they work and `rise` how high they are held. */
export function soar(pose: Pose, beat: number, much: number, rise = 0.1): void {
  pose[Wing.open] = 1
  pose[Wing.fold] = 0
  pose[Wing.flap] = rise + wave(beat) * 0.72 * much
  // The tips lag behind, and close on the way up.
  pose[Wing.tip] = rise * 0.4 + wave(beat - 0.17) * 0.5 * much - 0.18 * much
}

/** When each leg starts its step: left front, right front, left hind, right hind. */
const GAITS = {
  walk: { at: [0.25, 0.75, 0, 0.5], down: 0.64, reach: 0.46, fold: 0.75, spine: 0 },
  trot: { at: [0, 0.5, 0.5, 0], down: 0.48, reach: 0.5, fold: 1.05, spine: 0 },
  /** All four at once, off the ground in between. */
  bound: { at: [0.08, 0.02, 0.5, 0.56], down: 0.34, reach: 0.78, fold: 1.35, spine: 0.16 },
} as const
export type Gait = keyof typeof GAITS

/** An animal going on four legs. `step` counts whole strides. */
export function pace(pose: Pose, gait: Gait, step: number, much: number): void {
  const { at, down, reach, fold } = GAITS[gait]
  for (let i = 0; i < 4; i++) {
    const [swing, lift] = stepping((step + at[i]) % 1, down)
    const hind = i > 1
    pose[Paw.foreL + i] += (swing * reach + (hind ? -0.04 : 0.06) + lift * (hind ? 0.12 : 0.2)) * much
    pose[Paw.foldFL + i] += lift * fold * (hind ? 0.85 : 1) * much
  }
  if (gait === 'walk') {
    pose[Paw.neck] += wave(step * 2) * 0.045 * much
    pose[Paw.head] -= wave(step * 2) * 0.03 * much
  }
}

/** Nose up and metres down that go with a dog's sit. */
export const SIT = { pitch: 0.72, lift: -0.05 } as const

/** A dog on its haunches, front legs straight. The whole body tips up by `SIT.pitch` as well. */
export function sitting(pose: Pose, much: number): void {
  if (much < 0.01) return
  for (const leg of [Paw.foreL, Paw.foreR]) pose[leg] -= SIT.pitch * much
  for (const leg of [Paw.hindL, Paw.hindR]) pose[leg] += 0.75 * much
  for (const fold of [Paw.foldHL, Paw.foldHR]) pose[fold] += 1.7 * much
  pose[Paw.neck] -= 0.28 * much
  pose[Paw.head] -= 0.32 * much
}

/** Mouth in the grass. */
export function graze(pose: Pose, t: number, down: number): void {
  pose[Paw.neck] -= (1.72 + wave(t * 0.9) * 0.05) * down
  pose[Paw.head] += (0.28 + wave(t * 2.3) * 0.05) * down
}
