"""The check catalogue (spec 2.4). Each group module exports CHECKS."""

from leak_test.checks import fp, local, net, score
from leak_test.model import Check

CATALOGUE: tuple[Check, ...] = (*net.CHECKS, *fp.CHECKS, *score.CHECKS, *local.CHECKS)
