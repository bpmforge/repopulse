# Near-misses for the fact rules.
import subprocess


@property
def name(self):
    return self._name


def run():
    subprocess.run(["ls", "-l"])
    cur.execute("SELECT 1")
    return dict(path="x")
