opcode vcs_mixer_ramp, a, ki
 kTarget, iInitial xin
 kPrevious init iInitial
 kBlocksLeft init 1
 if kTarget != kPrevious then
  kBlocksLeft = ceil(0.02 * sr / ksmps) + 1
  kPrevious = kTarget
 endif
 if kBlocksLeft > 0 then
  aValue vcs_mixer_active_ramp kTarget, iInitial
  kBlocksLeft -= 1
 else
  aValue = kTarget
 endif
 xout aValue
endop
