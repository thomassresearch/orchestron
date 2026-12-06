"""Instance-local Granular Clouds DSP. All storage is initialized with the insert."""

# One octave per scale. Searching adjacent octaves also handles negative intervals.
_SCALES = [
    range(12), (0, 2, 4, 5, 7, 9, 11), (0, 2, 3, 5, 7, 8, 10),
    (0, 2, 4, 7, 9), (0, 3, 5, 7, 10), (0, 4, 7), (0, 3, 7),
]
_MASK = ", ".join(str(int(note in scale)) for scale in _SCALES for note in range(12))

CLOUDS_OPCODE = r"""opcode vcs_granular_clouds, aa, aaikkkkkkkkkkkkkkkkkkkkkkkkkkk
 setksmps 1
 aL, aR, iBuffer, kFreeze, kPos, kSpray, kSize, kDensity, kJitter, kAmp, kReverse, kWindow, kPitch, kVar, kScale, kSpread, kDry, kWet, kAuto, kThreshold, kSilence, kTrigger, kDuration, kFade, kSync, kDivision, kReverb, kMix, kGain, kBpm xin
 ; Retain two seconds of detection history and half a second of safety
 ; behind the oldest selectable grain until every old reader has finished.
 iHistory = int(limit(iBuffer, .25, 8) * sr)
 iLen = iHistory + int(2.5 * sr) + 4
 kLeft[] init iLen
 kRight[] init iLen
 iMask[] fillarray @MASK@
 iIntervals[] fillarray .0625, .083333333333, .125, .166666666667, .25, .333333333333, .5, .666666666667, 1
 kRead[] init 32
 kStep[] init 32
 kPhase[] init 32
 kInc[] init 32
 kShape[] init 32
 kGL[] init 32
 kGR[] init 32
 kCount init 0
 kWrite init 0
 kValid init 0
 kQuiet init 0
 kHeard init 0
 kHeld init 0
 kTail init 0
 kElapsed init 0
 kTrim init 0
 kPrev init 0
 kClock init 0
 kOffset init 0
 kSeed init .718271
 kLevel init 1
 kL downsamp aL
 kR downsamp aR
 kSound = (max(abs(kL), abs(kR)) > ampdb(limit(kThreshold, -80, -20)) * 0dbfs ? 1 : 0)
 kEdge = (kTrigger >= .5 && kPrev < .5 ? 1 : 0)
 kPrev = kTrigger
 ; A manual trigger during sustained sound waits for a gap before rearming.
 if kFreeze >= .5 then
  kHeld = 1
  kTail = 0
  kHeard = 0
  kQuiet = 0
 else
  if kHeld == 1 then
   kHeld = 0
   kTrim = 0
  endif
  if kSound == 1 then
   if kQuiet >= .005 * sr && kTail == 1 then
    kTail = 0
    kTrim = 0
   endif
   kQuiet = 0
   kHeard = 1
  else
   kQuiet = min(kQuiet + 1, 2 * sr + 1)
  endif
  if kTail == 0 then
   kLeft[kWrite] = kL
   kRight[kWrite] = kR
   kWrite = (kWrite + 1) % iLen
   kValid = min(kValid + 1, iLen)
  endif
  if kEdge == 1 || (kAuto >= .5 && kTail == 0 && kHeard == 1 && kQuiet >= limit(kSilence, 50, 2000) * .001 * sr) then
   if kTail == 0 then
    kTrim = min(kQuiet, kValid)
   endif
   kTail = 1
   kElapsed = 0
   kHeard = 0
  endif
 endif
 kTarget = 1
 if kTail == 1 then
  kTime = limit(kDuration, .1, 30)
  kTarget = limit((kTime - kElapsed) / limit(kFade, .01, kTime), 0, 1)
  kElapsed = min(30, kElapsed + 1 / sr)
 endif
 kLevel += limit(kTarget - kLevel, -200 / sr, 200 / sr)
 kClock -= 1
 if kClock <= 0 && kLevel > 0 then
  kAvailable = min(iHistory, kValid - kTrim)
  if kAvailable >= .005 * sr && kCount < 32 then
   ; Each independent draw is private to this instance.
   kSeed = frac(kSeed * 16807 + .314159265)
   kSemis = limit(kPitch + (2 * kSeed - 1) * limit(kVar, 0, 24), -24, 24)
   kMode = round(limit(kScale, 0, 7))
   if kMode > 0 then
    kBase = floor(kSemis / 12) * 12
    kBest = kBase + 12
    kN = 0
    while kN < 12 do
     if iMask[(kMode - 1) * 12 + kN] == 1 && abs(kBase + kN - kSemis) < abs(kBest - kSemis) then
      kBest = kBase + kN
     endif
     kN += 1
    od
    kSemis = kBest
   endif
   kRate = pow(2, kSemis / 12)
   kSeed = frac(kSeed * 16807 + .314159265)
   kBack = (kSeed * 100 < kReverse ? 1 : 0)
   ; Fit the full interpolated read into recorded history, even at startup.
   kSamples = min(int(sr * .001 * limit(kSize, 5, 500)), int((kAvailable - 2) / kRate))
   kSpan = kSamples * kRate
   kSeed = frac(kSeed * 16807 + .314159265)
   kFraction = limit((kPos + (2 * kSeed - 1) * kSpray) * .01, 0, 1)
   kStart = kWrite - kTrim - 2 - kSpan - kFraction * (kAvailable - 2 - kSpan)
   kRead[kCount] = (kStart + kBack * kSpan + iLen) % iLen
   kStep[kCount] = (kBack == 1 ? -kRate : kRate)
   kPhase[kCount] = 0
   kInc[kCount] = 1 / kSamples
   kShape[kCount] = round(limit(kWindow, 0, 2))
   kSeed = frac(kSeed * 16807 + .314159265)
   kBalance = (2 * kSeed - 1) * limit(kSpread * .01, 0, 1)
   kSeed = frac(kSeed * 16807 + .314159265)
   kVol = 1 - kSeed * limit(kAmp * .01, 0, 1)
   kGL[kCount] = kVol * min(1, 1 - kBalance)
   kGR[kCount] = kVol * min(1, 1 + kBalance)
   kCount += 1
  endif
  kPeriod = sr / limit(kDensity, 1, 100)
  if kSync >= .5 then
   kPeriod = sr * 60 / (kBpm > 0 ? kBpm : 120) * iIntervals[round(limit(kDivision, 0, 8))]
  endif
  ; Difference of adjacent offsets keeps jitter anchored to the ideal grid.
  kSeed = frac(kSeed * 16807 + .314159265)
  kNext = (kSeed - .5) * .95 * limit(kJitter * .01, 0, 1)
  kClock += max(1, kPeriod * (1 + kNext - kOffset))
  kOffset = kNext
 elseif kLevel == 0 then
  kClock = 0
 endif
 kSumL = 0
 kSumR = 0
 kWeight = 0
 kV = 0
 while kV < kCount do
  kP = kPhase[kV]
  if kShape[kV] == 0 then
   kW = .5 - .5 * cos(2 * $M_PI * kP)
  elseif kShape[kV] == 1 then
   kW = sin($M_PI * kP)
  else
   kW = .5 - .5 * cos($M_PI * min(1, 4 * min(kP, 1 - kP)))
  endif
  kIndex = kRead[kV]
  kA = int(kIndex)
  kB = (kA + 1 == iLen ? 0 : kA + 1)
  kFrac = kIndex - kA
  kSumL += (kLeft[kA] + kFrac * (kLeft[kB] - kLeft[kA])) * kW * kGL[kV]
  kSumR += (kRight[kA] + kFrac * (kRight[kB] - kRight[kA])) * kW * kGR[kV]
  kWeight += kW
  kIndex += kStep[kV]
  kRead[kV] = (kIndex < 0 ? kIndex + iLen : (kIndex >= iLen ? kIndex - iLen : kIndex))
  kPhase[kV] = kP + kInc[kV]
  if kPhase[kV] >= 1 then
   ; Dense active list: remove in constant time, never steal a playing grain.
   kCount -= 1
   kRead[kV] = kRead[kCount]
   kStep[kV] = kStep[kCount]
   kPhase[kV] = kPhase[kCount]
   kInc[kV] = kInc[kCount]
   kShape[kV] = kShape[kCount]
   kGL[kV] = kGL[kCount]
   kGR[kV] = kGR[kCount]
  else
   kV += 1
  endif
 od
 aCloudL = kSumL / max(1, kWeight)
 aCloudR = kSumR / max(1, kWeight)
 aRevL, aRevR reverbsc aCloudL, aCloudR, .78, 8500
 ; Seed smoothly changing controls on the first sample, including dry bypass.
 kSmooth init 1
 kFx init 0
 kM init 0
 kD init 0
 kPan init 0
 kOut init 0
 kFx += (limit(kReverb * .01, 0, 1) - kFx) * kSmooth
 kM += (limit(kMix * .01, 0, 1) - kM) * kSmooth
 kD += (limit(kDry * .01, -1, 1) - kD) * kSmooth
 kPan += (limit(kWet * .01, -1, 1) - kPan) * kSmooth
 kOut += (ampdb(limit(kGain, -60, 6)) - kOut) * kSmooth
 kSmooth = 1 - exp(-160 / sr)
 aWetL = (aCloudL * (1 - kFx) + aRevL * kFx) * kLevel
 aWetR = (aCloudR * (1 - kFx) + aRevR * kFx) * kLevel
 aOutL = (aL * (1 - kM) * min(1, 1 - kD) + aWetL * kM * min(1, 1 - kPan)) * kOut
 aOutR = (aR * (1 - kM) * min(1, 1 + kD) + aWetR * kM * min(1, 1 + kPan)) * kOut
 xout aOutL, aOutR
endop""".replace("@MASK@", _MASK)
