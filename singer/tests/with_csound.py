"""Test-only concurrent app load. Copy this and phase 0's backing, reader and pull_trace modules to /tmp."""

import json
import sys
from threading import Thread
from time import monotonic, sleep

from backing import Mix

if sys.argv[1:2] == ["--choir"]:
    from backend.tools.singer_choir_qualification import main

    del sys.argv[1]
else:
    from backend.tools.singer_qualification import main

if __name__ == "__main__":
    errors = []

    def prepare():
        try:
            main()
        except BaseException as exc:
            errors.append(exc)

    mix = Mix(False)
    try:
        worker = Thread(target=prepare)
        worker.start()
        start = monotonic()
        while worker.is_alive():
            mix.pull(16)
            sleep(max(0, start + len(mix.rows) * 512 / 48000 - monotonic()))
        worker.join()
        summary = mix.summary()
        assert summary["min_second_peak"] > 0
        print(json.dumps(summary))
        if errors:
            raise errors[0]
    finally:
        mix.close()
