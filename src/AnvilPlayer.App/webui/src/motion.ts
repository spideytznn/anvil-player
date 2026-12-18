// The native overlay uses the same curve (MotionCurve::Fluid).
export const fluid = [0.16, 1, 0.3, 1] as const
export const depart = [0.4, 0, 0.85, 0.45] as const
export const reflow = { duration: 0.46, delay: 0.075, ease: [0.32, 0.1, 0.18, 1] as const }
export const reveal = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -5, pointerEvents: 'none' as const, transition: { duration: 0.14, ease: depart } },
  transition: { duration: 0.32, ease: fluid }
}
export const fade = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, pointerEvents: 'none' as const, transition: { duration: 0.16, ease: depart } },
  transition: { duration: 0.24, ease: fluid }
}
