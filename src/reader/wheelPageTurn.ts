export interface WheelPageTurnState {
  accumulated: number;
  direction: -1 | 0 | 1;
  lastEventAt: number;
  lastTurnAt: number;
  lastTurnDirection: -1 | 0 | 1;
  continuousUntil: number;
}

export interface WheelPageTurnInput {
  deltaY: number;
  deltaX?: number;
  deltaMode: number;
  viewportHeight: number;
  now: number;
}

export function createWheelPageTurnState(): WheelPageTurnState {
  return {
    accumulated: 0,
    direction: 0,
    lastEventAt: 0,
    lastTurnAt: 0,
    lastTurnDirection: 0,
    continuousUntil: 0,
  };
}

export function resetWheelPageTurnState(state: WheelPageTurnState): void {
  state.accumulated = 0;
  state.direction = 0;
  state.lastTurnDirection = 0;
  state.lastEventAt = 0;
  state.lastTurnAt = 0;
  state.continuousUntil = 0;
}

export function normalizeWheelDeltaY(
  deltaY: number,
  deltaMode: number,
  viewportHeight: number,
): number {
  if (deltaMode === 1) return deltaY * 33.33;
  if (deltaMode === 2) return deltaY * Math.max(1, viewportHeight);
  return deltaY;
}

export function consumeWheelPageTurn(
  state: WheelPageTurnState,
  input: WheelPageTurnInput,
): -1 | 0 | 1 {
  const pixelDeltaY = normalizeWheelDeltaY(
    input.deltaY,
    input.deltaMode,
    input.viewportHeight,
  );
  if (!Number.isFinite(pixelDeltaY) || Math.abs(pixelDeltaY) < 0.5) return 0;

  const absY = Math.abs(pixelDeltaY);
  const absX = Math.abs(input.deltaX ?? 0);
  if (absX > absY * 1.5 && absY < 16) return 0;

  const eventGap = state.lastEventAt > 0
    ? input.now - state.lastEventAt
    : Number.POSITIVE_INFINITY;
  state.lastEventAt = input.now;

  const direction: -1 | 1 = pixelDeltaY > 0 ? 1 : -1;
  if (eventGap > 180 || (state.direction !== 0 && state.direction !== direction)) {
    state.accumulated = 0;
  }

  const isLineOrPageMode = input.deltaMode !== 0;
  const isStandardNotch = absX < 1 && absY >= 48 && input.now >= state.continuousUntil;
  const isShortLineNotch = absX < 1 && absY >= 28 && absY < 48 && eventGap >= 35 && input.now >= state.continuousUntil;
  const isDiscrete = isLineOrPageMode || isStandardNotch || isShortLineNotch;

  if (isDiscrete) {
    state.accumulated = 0;
    state.direction = direction;
    state.lastTurnAt = input.now;
    state.lastTurnDirection = direction;
    return direction;
  }

  state.continuousUntil = input.now + 260;
  const reversed = state.lastTurnDirection !== 0 && direction !== state.lastTurnDirection;
  if (!reversed && state.lastTurnAt > 0 && input.now - state.lastTurnAt < 115) {
    return 0;
  }

  state.accumulated += pixelDeltaY;
  state.direction = direction;

  const freshTurn = state.lastTurnAt === 0 || input.now - state.lastTurnAt > 240;
  const threshold = reversed || freshTurn ? 28 : 55;
  if (Math.abs(state.accumulated) >= threshold) {
    state.accumulated = 0;
    state.lastTurnAt = input.now;
    state.lastTurnDirection = direction;
    return direction;
  }

  return 0;
}
