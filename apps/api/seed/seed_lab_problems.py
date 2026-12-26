"""Coding problems of the portal itself, for every college. Deterministic: the answers come from the solutions below.

Run alone on a server that has no demo data: python seed/seed_lab_problems.py
"""
import datetime
import random
import sys
from pathlib import Path

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT
from models.schema import LabProblem

LANGUAGES = ["Python", "Java", "C", "C++", "JavaScript"]
BEGAN = datetime.datetime(2026, 1, 1)
STARTERS = {
    "Python": "import sys\n\n\ndef solve(data):\n    # data holds the words of the input\n    return \"\"\n\n\nprint(solve(sys.stdin.read().split()))\n",
    "Java": "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        Scanner in = new Scanner(System.in);\n        // Read the input, then print the answer\n    }\n}\n",
    "C": "#include <stdio.h>\n\nint main(void) {\n    /* Read the input, then print the answer */\n    return 0;\n}\n",
    "C++": "#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n    ios::sync_with_stdio(false);\n    cin.tie(nullptr);\n    // Read the input, then print the answer\n}\n",
    "JavaScript": "const data = require(\"fs\").readFileSync(0, \"utf8\").split(/\\s+/).filter(Boolean);\n// data holds the words of the input\nconsole.log(\"\");\n",
}


def pair_sum(text):
    first, second = text.split("\n")[:2]
    numbers, target = list(map(int, first.split())), int(second)
    seen = {}
    for i, n in enumerate(numbers):
        if target - n in seen:
            return f"{seen[target - n]} {i}"
        seen.setdefault(n, i)
    return "-1"


def brackets(text):
    stack, match = [], {")": "(", "]": "[", "}": "{"}
    for c in text.strip():
        if c in "([{":
            stack.append(c)
        elif not stack or stack.pop() != match[c]:
            return "NO"
    return "NO" if stack else "YES"


def words(text):
    count = {}
    for w in text.split():
        count[w] = count.get(w, 0) + 1
    return "\n".join(f"{w} {n}" for w, n in sorted(count.items(), key=lambda p: (-p[1], p[0]))[:3])


def ints(text):
    return list(map(int, text.split()))


def best_run(text):
    _, *a = ints(text)
    best = here = a[0]
    for n in a[1:]:
        here = max(n, here + n)
        best = max(best, here)
    return str(best)


def search(text):
    n, target, *a = ints(text)
    import bisect
    i = bisect.bisect_left(a[:n], target)
    return str(i if i < n and a[i] == target else -1)


def merge(text):
    n, *a = ints(text)
    out = []
    for lo, hi in sorted(zip(a[::2], a[1::2])):
        if out and lo <= out[-1][1]:
            out[-1][1] = max(out[-1][1], hi)
        else:
            out.append([lo, hi])
    return "\n".join(f"{lo} {hi}" for lo, hi in out)


def distinct(text):
    s, last, start, best = text.strip(), {}, 0, 0
    for i, c in enumerate(s):
        if last.get(c, -1) >= start:
            start = last[c] + 1
        last[c] = i
        best = max(best, i - start + 1)
    return str(best)


def islands(text):
    grid = [list(r) for r in text.split("\n")[1:] if r]
    found = 0
    for r in range(len(grid)):
        for c in range(len(grid[0])):
            if grid[r][c] == "1":
                found += 1
                todo = [(r, c)]
                grid[r][c] = "0"
                while todo:
                    y, x = todo.pop()
                    for v, u in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                        if 0 <= v < len(grid) and 0 <= u < len(grid[0]) and grid[v][u] == "1":
                            grid[v][u] = "0"
                            todo.append((v, u))
    return str(found)


def coins(text):
    amount, _, *kinds = ints(text)
    best = [0] + [amount + 1] * amount
    for k in kinds:
        for v in range(k, amount + 1):
            best[v] = min(best[v], best[v - k] + 1)
    return str(best[amount] if best[amount] <= amount else -1)


def shortest(text):
    import heapq
    n, m, *rest = ints(text)
    edges = {i: [] for i in range(1, n + 1)}
    for i in range(m):
        a, b, w = rest[3 * i:3 * i + 3]
        edges[a].append((b, w))
        edges[b].append((a, w))
    dist, todo = {}, [(0, 1)]
    while todo:
        d, a = heapq.heappop(todo)
        if a not in dist:
            dist[a] = d
            for b, w in edges[a]:
                heapq.heappush(todo, (d + w, b))
    return str(dist.get(n, -1))


def common(text):
    a, b = text.split()
    row = [0] * (len(b) + 1)
    for x in a:
        before = 0
        for j, y in enumerate(b, 1):
            before, row[j] = row[j], before + 1 if x == y else max(row[j], row[j - 1])
    return str(row[-1])


def inversions(text):
    _, *a = ints(text)

    def count(a):
        if len(a) < 2:
            return a, 0
        left, x = count(a[:len(a) // 2])
        right, y = count(a[len(a) // 2:])
        out, i, j, n = [], 0, 0, x + y
        while i < len(left) or j < len(right):
            if j == len(right) or i < len(left) and left[i] <= right[j]:
                out.append(left[i])
                i += 1
            else:
                out.append(right[j])
                j += 1
                n += len(left) - i
        return out, n
    return str(count(a)[1])


def numbers(rng, n, low, high):
    return " ".join(str(rng.randint(low, high)) for _ in range(n))


def listed(rng, n, low, high):
    return f"{n}\n{numbers(rng, n, low, high)}\n"


def grid(rng, rows, columns, share):
    return f"{rows} {columns}\n" + "\n".join("".join("1" if rng.random() < share else "0" for _ in range(columns)) for _ in range(rows)) + "\n"


def network(rng, n, m):
    edges = [(rng.randint(1, i - 1), i, rng.randint(1, 1000)) for i in range(2, n + 1)]
    edges += [(rng.randint(1, n), rng.randint(1, n), rng.randint(1, 1000)) for _ in range(m - len(edges))]
    return f"{n} {m}\n" + "\n".join(f"{a} {b} {w}" for a, b, w in edges) + "\n"


def in_order(rng, n):
    a = sorted(rng.sample(range(-10**6, 10**6), n))
    return f"{n} {rng.choice(a)}\n{' '.join(map(str, a))}\n"


def spans(rng, n, high):
    rows = []
    for _ in range(n):
        lo = rng.randint(0, high)
        rows.append(f"{lo} {lo + rng.randint(0, 40)}")
    return f"{n}\n" + "\n".join(rows) + "\n"


# key, title, difficulty, topics, solution, description, input, output, constraints, samples, hidden inputs
PROBLEMS = [
    ("pair-sum", "Pair sum", "Easy", ["Arrays", "Hashing"], pair_sum,
     "Find two different positions in a list whose numbers add up to the target.",
     "Line 1: the numbers, separated by spaces.\nLine 2: the target.",
     "The two positions, counted from 0, the smaller one first. If there are several pairs, print the one whose second position is smallest. Print -1 when there is none.",
     "2 to 15 000 numbers, each between -1 000 000 and 1 000 000",
     ["2 7 11 15\n9\n", "3 3\n6\n"],
     lambda r: ["1 2 3\n7\n", "-4 9 5 4\n0\n", "0 0 0\n0\n", "5 1\n10\n", numbers(r, 400, -99, 99) + "\n17\n",
                " ".join(map(str, range(2, 30002, 2))) + "\n59998\n"]),
    ("balanced-brackets", "Balanced brackets", "Easy", ["Stack", "Strings"], brackets,
     "Decide whether every bracket is closed by the right bracket in the right order.",
     "One line with the characters ( ) [ ] { }.", "YES or NO.", "1 to 90 000 characters", ["([]{})\n", "([)]\n"],
     lambda r: ["(\n", "]\n", "{[()()]}\n", "((())\n", "(" * 45000 + ")" * 45000 + "\n", "([{" * 9000 + "}])" * 8999 + "}]]\n"]),
    ("common-words", "Most common words", "Easy", ["Hashing", "Sorting"], words,
     "Print the three words that occur most often. Words with the same count are in alphabetical order.",
     "Lower case words separated by spaces.", "Up to three lines: the word and its count.", "1 to 20 000 words",
     ["red blue red green blue red\n", "one\n"],
     lambda r: ["b a c d\n", "z z y y x x w\n", " ".join(r.choice(["ant", "bee", "cat", "dog", "eel"]) for _ in range(900)) + "\n",
                " ".join("w" + str(r.randint(1, 3000)) for _ in range(14000)) + "\n"]),
    ("binary-search", "Search in a sorted list", "Easy", ["Binary search", "Arrays"], search,
     "The numbers are different and in rising order. Print the position of the target.",
     "Line 1: the count n and the target.\nLine 2: n numbers.", "The position, counted from 0, or -1.", "1 to 10 000 numbers",
     ["5 7\n1 3 5 7 9\n", "3 4\n1 3 5\n"],
     lambda r: ["1 1\n1\n", "1 2\n1\n", "4 0\n1 2 3 4\n", in_order(r, 50), in_order(r, 9000)]),
    ("best-run", "Largest sum of a run", "Medium", ["Dynamic programming", "Arrays"], best_run,
     "Choose neighbouring numbers, at least one, so that their sum is as large as possible.",
     "Line 1: the count n.\nLine 2: n numbers.", "The largest sum.", "1 to 20 000 numbers, each between -10 000 and 10 000",
     ["9\n-2 1 -3 4 -1 2 1 -5 4\n", "3\n-5 -2 -9\n"],
     lambda r: ["1\n0\n", "2\n-1 5\n", "4\n5 -9 6 -2\n", listed(r, 300, -100, 100), listed(r, 14000, -10000, 10000)]),
    ("merge-intervals", "Merge the intervals", "Medium", ["Sorting", "Intervals"], merge,
     "Join all intervals that overlap or touch at an end.", "Line 1: the count n.\nThen n lines with the start and the end.",
     "The joined intervals by start, one on each line.", "1 to 5 000 intervals, 0 <= start <= end <= 1 000 000",
     ["4\n1 3\n2 6\n8 10\n15 18\n", "2\n1 4\n4 5\n"],
     lambda r: ["1\n5 5\n", "3\n1 10\n2 3\n4 5\n", "3\n7 8\n4 5\n1 2\n", spans(r, 60, 900), spans(r, 5000, 300000)]),
    ("distinct-window", "Longest part without repeats", "Medium", ["Two pointers", "Strings"], distinct,
     "Find the length of the longest unbroken part of the text in which no character occurs twice.",
     "One line with letters and digits.", "The length.", "1 to 90 000 characters", ["abcabcbb\n", "bbbb\n"],
     lambda r: ["a\n", "abba\n", "abcdefghij\n", "".join(r.choice("abcdefgh") for _ in range(500)) + "\n",
                "".join(r.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(90000)) + "\n"]),
    ("count-islands", "Count the islands", "Medium", ["Graphs", "BFS and DFS"], islands,
     "1 is land and 0 is water. Land that touches up, down, left or right belongs to one island.",
     "Line 1: rows and columns.\nThen one line of 0 and 1 for each row.", "The number of islands.", "1 to 250 rows and columns",
     ["3 4\n1100\n0010\n0011\n", "1 1\n0\n"],
     lambda r: ["1 5\n10101\n", "3 3\n111\n101\n111\n", "2 2\n10\n01\n", grid(r, 40, 40, 0.5), "250 250\n" + ("1" * 250 + "\n") * 250, grid(r, 250, 250, 0.45)]),
    ("fewest-coins", "Fewest coins", "Medium", ["Dynamic programming"], coins,
     "Pay an amount exactly with as few coins as possible. Each kind of coin can be used any number of times.",
     "Line 1: the amount and the number of kinds.\nLine 2: the value of each kind.", "The number of coins, or -1 when the amount cannot be paid.",
     "0 <= amount <= 10 000, 1 to 12 kinds", ["11 3\n1 2 5\n", "3 1\n2\n"],
     lambda r: ["0 1\n7\n", "6 3\n1 3 4\n", "27 2\n4 5\n", "9999 4\n3 7 405 436\n", "7 2\n5 3\n"]),
    ("shortest-route", "Shortest route", "Hard", ["Graphs", "Shortest path", "Heap"], shortest,
     "Roads join n towns and can be used in both directions. Find the length of the shortest route from town 1 to town n.",
     "Line 1: the towns n and the roads m.\nThen m lines: two towns and the length of the road.", "The length, or -1 when there is no route.",
     "1 to 2 000 towns, up to 5 000 roads, lengths 1 to 1 000", ["4 4\n1 2 1\n2 3 2\n3 4 1\n1 4 9\n", "3 1\n1 2 5\n"],
     lambda r: ["1 0\n", "2 2\n1 2 7\n1 2 3\n", network(r, 30, 60), network(r, 400, 1500), network(r, 2000, 5000)]),
    ("common-subsequence", "Longest common subsequence", "Hard", ["Dynamic programming", "Strings"], common,
     "Find the length of the longest sequence of characters that occurs in both words in the same order. Other characters may be in between.",
     "Two lines with one word each.", "The length.", "1 to 1 000 letters each", ["abcde\nace\n", "abc\nxyz\n"],
     lambda r: ["a\na\n", "aaaa\naa\n", "bsbininm\njmjkbkjkv\n"] + ["\n".join("".join(r.choice("abcd") for _ in range(n)) for _ in range(2)) + "\n" for n in (120, 1000)]),
    ("count-inversions", "Count the inversions", "Hard", ["Divide and conquer", "Sorting"], inversions,
     "Count the pairs of positions i < j where the number at i is larger than the number at j.",
     "Line 1: the count n.\nLine 2: n numbers.", "The number of pairs. It can be larger than 2 147 483 647.",
     "1 to 45 000 numbers, each between 0 and 9", ["5\n2 4 1 3 5\n", "3\n1 2 3\n"],
     lambda r: ["1\n4\n", "4\n4 3 2 1\n", "4\n2 2 2 1\n", listed(r, 300, 0, 9), "40000\n" + " ".join(str(9 - i * 10 // 40000) for i in range(40000)) + "\n"]),
]


def seed_lab_problems(db: Session) -> int:
    """Adds missing problems and brings changed ones up to date. Submissions stay."""
    added = 0
    for number, (key, title, difficulty, topics, solution, text, given, wanted, limits, samples, hidden) in enumerate(PROBLEMS):
        row = db.get(LabProblem, "lpr_" + key)
        if not row:
            row = LabProblem(id="lpr_" + key, college_id=PLATFORM_TENANT)
            db.add(row)
            added += 1
        row.created_at = BEGAN + datetime.timedelta(minutes=number)
        row.title, row.difficulty, row.topics, row.languages, row.status = title, difficulty, topics, LANGUAGES, "published"
        row.body = dict(description=text, input=given, output=wanted, constraints=limits, starters=STARTERS)
        row.samples = [dict(stdin=s, expected=solution(s) + "\n", note="") for s in samples]
        row.hidden = [dict(stdin=s, expected=solution(s) + "\n", note="") for s in hidden(random.Random(key))]
        row.time_ms, row.memory_mb = 2000, 256
    return added


if __name__ == "__main__":
    from core.database import SessionLocal
    with SessionLocal() as session:
        print("Coding problems added:", seed_lab_problems(session))
        session.commit()
