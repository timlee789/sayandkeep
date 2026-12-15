/**
 * What the [▶ 듣기] player (app/keep/KeepPlayer.tsx) does next, kept apart from the audio element so it can be tested.
 * A piece's storage link can run out (a long piece, a long pause): on the first error the piece is opened again and
 * goes back to the same second; on a second error on the same piece the player moves on (or says it cannot play).
 * The "go back to that second" waits in `resume` and belongs to one piece only: starting any piece drops it, so it
 * can never land on the next piece.
 */
export type PlayerState = {
  at: number; // the piece now playing
  reloaded: number | null; // the piece already opened again once after an error
  resume: { piece: number; time: number } | null; // the second to go back to when that piece is ready again
};

export type PlayerEvent =
  | { type: "play"; piece: number }
  | { type: "ended" }
  | { type: "error"; time: number }
  | { type: "metadata" };

export type PlayerAction =
  | { load: number; again?: true } // put this piece in the player and play it (again: the same piece, a fresh link)
  | { seek: number } // the reopened piece is ready: go back to this second
  | { stop: true; broken?: true }
  | null;

export const PLAYER_START: PlayerState = { at: 0, reloaded: null, resume: null };

const start = (piece: number): [PlayerState, PlayerAction] => [{ at: piece, reloaded: null, resume: null }, { load: piece }];

export function playerStep(s: PlayerState, e: PlayerEvent, count: number): [PlayerState, PlayerAction] {
  switch (e.type) {
    case "play":
      return start(e.piece);
    case "ended":
      return s.at + 1 < count ? start(s.at + 1) : [PLAYER_START, { stop: true }];
    case "error":
      if (s.reloaded !== s.at) {
        return [{ at: s.at, reloaded: s.at, resume: e.time > 0 ? { piece: s.at, time: e.time } : null }, { load: s.at, again: true }];
      }
      return s.at + 1 < count ? start(s.at + 1) : [{ ...s, resume: null }, { stop: true, broken: true }];
    case "metadata": {
      const r = s.resume;
      return [{ ...s, resume: null }, r && r.piece === s.at ? { seek: r.time } : null];
    }
  }
}
