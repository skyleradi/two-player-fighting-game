// Keyboard state for both players, read as a pad rather than as events, so holding a key and
// tapping it behave the same way the fighting game loop expects.

const BINDINGS = [
  {
    side: 'p1',
    left: ['KeyA'],
    right: ['KeyD'],
    jump: ['KeyW'],
    down: ['KeyS'],
    // A Tekken pad is four buttons; this maps the four to the limb and the height, and gives the
    // throw and the super keys of their own. They cannot share a button: a button pair that both
    // commands answer to would always resolve to the first one, and the super would be
    // unreachable — which is exactly what a headless test caught.
    jab: ['KeyJ'],
    straight: ['KeyK'],
    lowKick: ['KeyU'],
    heavy: ['KeyL'],
    throw: ['KeyI'],
    super: ['KeyO'],
  },
  {
    side: 'p2',
    left: ['ArrowLeft'],
    right: ['ArrowRight'],
    jump: ['ArrowUp'],
    down: ['ArrowDown'],
    jab: ['Digit1'],
    straight: ['Digit2'],
    lowKick: ['Digit4'],
    heavy: ['Digit3'],
    throw: ['Digit5'],
    super: ['Digit6'],
  },
];

/** One reading per player per frame, in the shape Fighter.step expects. */
export function emptyPad() {
  return {
    left: false, right: false, back: false, jump: false, down: false,
    attack: false, throw: false, super: false,
  };
}

export class Input {
  constructor(target = window) {
    this.down = new Set();
    this.pads = { p1: emptyPad(), p2: emptyPad() };
    this.lastPad = { p1: emptyPad(), p2: emptyPad() };
    this.onRestart = null;
    this.onFlipCpu = null;
    // How long a direction has been held, for double-tap dashes.
    this.holdTime = { p1: {}, p2: {} };
    this.lastDir = { p1: 0, p2: 0 };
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

      // Four buttons, four moves. A button held across frames is still one move: the fighter
      // ignores a repeat, so mashing is about timing rather than about how hard you press.
      pad.attack = held(binding.heavy) ? 'roundhouse'
        : held(binding.lowKick) ? 'lowKick'
          : held(binding.straight) ? 'straight'
            : held(binding.jab) ? 'jab' : false;
      pad.throw = held(binding.throw);
      pad.super = held(binding.super);

      // "back" is what the fighter treats as guarding; the fighter resolves the direction,
      // because back is right for one player and left for the other.
      pad.back = pad.left !== pad.right ? (pad.left ? 'left' : 'right') : false;
    }
    return this.pads;
  }
}
