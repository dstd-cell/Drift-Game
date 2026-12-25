import { ChallengeSummary, GameMode } from './types';
import { TrackEnvironment } from './TrackEnvironment';

const STORAGE_KEY_BEST_SCORE = 'drift_racing_3d_best_score_v1';
const STORAGE_KEY_BEST_LAP = 'drift_racing_3d_best_lap_v1';

export const CHALLENGE_DURATION_SEC = 120; // 2-minute Drift Challenge run
export const CHALLENGE_TARGET_SCORE = 12000;

export class DriftScoring {
  public totalScore = 0;
  public currentDriftScore = 0;
  public comboMultiplier = 1;
  public maxCombo = 1;
  public bestScore = 0;
  public bestLapSec: number | null = null;

  public lap = 1;
  public readonly totalLapsChallenge = 3;
  public lapTimeSec = 0;
  public challengeTimeLeftSec = CHALLENGE_DURATION_SEC;

  public lastBankedPopup: { amount: number; id: number; lost?: boolean } | null = null;
  private popupCounter = 0;
  private popupTimer = 0;

  // Drift chaining state
  private comboGraceTimer = 0; // seconds remaining before banking current slide
  private readonly comboGraceMax = 1.65;
  private comboBuildAccum = 0;
  private activeDriftDuration = 0;

  // Checkpoint tracking
  private passedCheckpoints = new Set<number>();
  private lastProgress = 0;

  private mode: GameMode = 'free';

  constructor() {
    try {
      const savedScore = localStorage.getItem(STORAGE_KEY_BEST_SCORE);
      if (savedScore) this.bestScore = parseInt(savedScore, 10) || 0;
      const savedLap = localStorage.getItem(STORAGE_KEY_BEST_LAP);
      if (savedLap) {
        const parsed = parseFloat(savedLap);
        if (parsed > 10 && isFinite(parsed)) this.bestLapSec = parsed;
      }
    } catch {
      // ignore storage errors
    }
  }

  public getComboTimerRatio(): number {
    if (this.currentDriftScore <= 0) return 0;
    return Math.max(0, Math.min(1, this.comboGraceTimer / this.comboGraceMax));
  }

  public reset(mode: GameMode) {
    this.mode = mode;
    this.totalScore = 0;
    this.currentDriftScore = 0;
    this.comboMultiplier = 1;
    this.maxCombo = 1;
    this.lap = 1;
    this.lapTimeSec = 0;
    this.challengeTimeLeftSec = CHALLENGE_DURATION_SEC;
    this.comboGraceTimer = 0;
    this.comboBuildAccum = 0;
    this.activeDriftDuration = 0;
    this.passedCheckpoints.clear();
    this.lastProgress = 0.96; // spawned just behind Start/Finish line
    this.lastBankedPopup = null;
    this.popupTimer = 0;
  }

  public update(params: {
    dt: number;
    isDrifting: boolean;
    driftAngleDeg: number;
    speedMs: number;
    offTrack: boolean;
    impactStrength: number;
    track: TrackEnvironment;
    sampleIndex: number;
  }): { challengeEnded: boolean; bankedJustNow: boolean; lapCompleted: boolean } {
    const { dt, isDrifting, driftAngleDeg, speedMs, offTrack, impactStrength, track, sampleIndex } = params;
    let bankedJustNow = false;
    let lapCompleted = false;
    let challengeEnded = false;

    this.lapTimeSec += dt;
    if (this.mode === 'challenge') {
      this.challengeTimeLeftSec = Math.max(0, this.challengeTimeLeftSec - dt);
      if (this.challengeTimeLeftSec <= 0) {
        this.bankCurrentDrift();
        challengeEnded = true;
      }
    }

    if (this.popupTimer > 0) {
      this.popupTimer -= dt;
      if (this.popupTimer <= 0) {
        this.lastBankedPopup = null;
      }
    }

    // Hard collision cancels unbanked drift combo!
    if (impactStrength > 0.34 && this.currentDriftScore > 20) {
      this.loseCurrentDrift();
    }

    // Calculate live drift points
    if (isDrifting && driftAngleDeg >= 10 && speedMs >= 5.5 && !offTrack) {
      this.activeDriftDuration += dt;
      const angleBonus = Math.min(2.6, Math.pow(driftAngleDeg / 22, 1.15));
      const speedBonus = Math.min(2.2, speedMs / 18);
      const smoothnessBonus = 1 + Math.min(0.65, this.activeDriftDuration * 0.14);
      const ptsPerSec = 145 * angleBonus * speedBonus * smoothnessBonus;
      this.currentDriftScore += ptsPerSec * dt;
      this.comboGraceTimer = this.comboGraceMax;

      // Escalate combo multiplier up to 10x with sustained / chained drifting
      this.comboBuildAccum += dt * (0.45 + angleBonus * 0.25);
      const targetMult = Math.min(10, 1 + Math.floor(this.comboBuildAccum / 2.2));
      if (targetMult > this.comboMultiplier) {
        this.comboMultiplier = targetMult;
        if (this.comboMultiplier > this.maxCombo) this.maxCombo = this.comboMultiplier;
      }
    } else if (this.currentDriftScore > 0) {
      this.comboGraceTimer -= dt;
      if (offTrack && driftAngleDeg > 5) {
        this.comboGraceTimer -= dt * 1.4; // faster drain off-track
      }
      if (this.comboGraceTimer <= 0) {
        bankedJustNow = this.bankCurrentDrift();
      }
    } else {
      this.activeDriftDuration = 0;
      this.comboBuildAccum = 0;
    }

    // ---- Checkpoint & Lap Progression ----
    const count = track.getSampleCount();
    const rel = (sampleIndex - track.startFinishIndex + count) % count;
    const progress = rel / count;

    // Mark checkpoints passed along the lap
    track.checkpointIndices.forEach((cpIdx, idx) => {
      let diff = Math.abs(sampleIndex - cpIdx);
      if (diff > count * 0.5) diff = count - diff;
      if (diff < 18) {
        this.passedCheckpoints.add(idx);
      }
    });

    // Crossed Start/Finish forward after clearing at least 3 of 4 checkpoints
    if (this.lastProgress > 0.8 && progress < 0.2 && this.passedCheckpoints.size >= 3) {
      lapCompleted = true;
      if (this.lapTimeSec > 18) {
        if (this.bestLapSec === null || this.lapTimeSec < this.bestLapSec) {
          this.bestLapSec = this.lapTimeSec;
          this.persistBestLap();
        }
      }
      this.lapTimeSec = 0;
      this.passedCheckpoints.clear();
      this.lap += 1;

      if (this.mode === 'challenge' && this.lap > this.totalLapsChallenge) {
        this.bankCurrentDrift();
        this.lap = this.totalLapsChallenge;
        challengeEnded = true;
      }
    }

    this.lastProgress = progress;

    return { challengeEnded, bankedJustNow, lapCompleted };
  }

  public bankCurrentDrift(): boolean {
    if (this.currentDriftScore < 20) {
      this.currentDriftScore = 0;
      this.comboMultiplier = 1;
      this.comboBuildAccum = 0;
      this.activeDriftDuration = 0;
      this.comboGraceTimer = 0;
      return false;
    }

    const awarded = Math.round(this.currentDriftScore * this.comboMultiplier);
    this.totalScore += awarded;
    if (this.totalScore > this.bestScore) {
      this.bestScore = this.totalScore;
      this.persistBestScore();
    }
    this.popupCounter++;
    this.lastBankedPopup = { amount: awarded, id: this.popupCounter, lost: false };
    this.popupTimer = 1.65;

    this.currentDriftScore = 0;
    this.comboMultiplier = 1;
    this.comboBuildAccum = 0;
    this.activeDriftDuration = 0;
    this.comboGraceTimer = 0;
    return true;
  }

  private loseCurrentDrift() {
    const lost = Math.round(this.currentDriftScore * this.comboMultiplier);
    this.popupCounter++;
    this.lastBankedPopup = { amount: lost, id: this.popupCounter, lost: true };
    this.popupTimer = 1.35;

    this.currentDriftScore = 0;
    this.comboMultiplier = 1;
    this.comboBuildAccum = 0;
    this.activeDriftDuration = 0;
    this.comboGraceTimer = 0;
  }

  public buildChallengeSummary(): ChallengeSummary {
    const isNewBest = this.totalScore >= this.bestScore && this.totalScore > 0;
    const rank: ChallengeSummary['rank'] =
      this.totalScore >= 26000
        ? 'S'
        : this.totalScore >= CHALLENGE_TARGET_SCORE
        ? 'A'
        : this.totalScore >= 6000
        ? 'B'
        : 'C';
    return {
      totalScore: Math.round(this.totalScore),
      bestScore: Math.round(this.bestScore),
      isNewBest,
      maxCombo: this.maxCombo,
      lapsCompleted: Math.max(0, this.lap - 1),
      bestLapSec: this.bestLapSec,
      rank,
      passed: this.totalScore >= CHALLENGE_TARGET_SCORE,
    };
  }

  private persistBestScore() {
    try {
      localStorage.setItem(STORAGE_KEY_BEST_SCORE, String(Math.round(this.bestScore)));
    } catch {
      // ignore
    }
  }

  private persistBestLap() {
    try {
      if (this.bestLapSec !== null) {
        localStorage.setItem(STORAGE_KEY_BEST_LAP, this.bestLapSec.toFixed(2));
      }
    } catch {
      // ignore
    }
  }
}
