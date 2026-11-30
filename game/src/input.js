// Keyboard state for both players, read as a pad rather than as events, so holding a key and
// tapping it behave the same way the fighting game loop expects.

const BINDINGS = [
  {
    side: 'p1',
    left: ['KeyA'],
    right: ['KeyD'],
    jump: ['KeyW'],
    down: ['KeyS'],
    jab: ['KeyJ'],
    kick: ['KeyK'],
    heavy: ['KeyL'],
  },
  {
    side: 'p2',
    left: ['ArrowLeft'],
    right: ['ArrowRight'],
    jump: ['ArrowUp'],
    down: ['ArrowDown'],
    jab: ['Digit1'],
    kick: ['Digit2'],
    heavy: ['Digit3'],
  },
];

/** One reading per player per frame, in the shape Fighter.step expects. */
export function emptyPad() {
  return { left: false, right: false, back: false, jump: false, down: false, attack: false };
}

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.pads = { p1: emptyPad(), p2: emptyPad() };
    this.lastPad = { p1: emptyPad(), p2: emptyPad() };
    this.onRestart = null;
    this.onFlipCpu = null;
    target.addEventListener('keydown', (e) => {
      if (e.code === 'KeyR' && !e.repeat) this.onRestart?.();
      if (e.code === 'KeyF' && !e.repeat) this.onFlipCpu?.();
      // Arrow keys scroll the page otherwise, which makes the stage jump while playing.
      if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
      this.down.add(e.code);
    });
    target.addEventListener('keyup', (e) => this.down.delete(e.code));
    target.addEventListener('blur', () => this.down.clear());
  }

  /** Fold this frame's held keys into each player's pad. */
  poll() {
    for (const binding of BINDINGS) {
      const pad = this.pads[binding.side];
      const held = (codes) => codes.some((code) => this.down.has(code));
      pad.left = held(binding.left);
      pad.right = held(binding.right);
      pad.jump = held(binding.jump);
      pad.down = held(binding.down);
      const jab = held(binding.jab);
      const kick = held(binding.kick);
      const heavy = held(binding.heavy);
      // One byte of attack: the strongest button held wins the frame, so a mash never
      // produces two moves at once.
      pad.attack = heavy ? 'heavy' : kick ? 'kick' : jab ? 'jab' : false;
      // "back" is what the fighter treats as guarding; the fighter resolves the direction,
      // because back is right for one player and left for the other.
      pad.back = pad.left !== pad.right ? (pad.left ? 'left' : 'right') : false;
    }
    return this.pads;
  }
}
