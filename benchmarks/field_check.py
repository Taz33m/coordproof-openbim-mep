"""Convert the Greenway Hub logger sheet and reproduce its complete-pair average."""

import argparse
import csv
import hashlib
import math
from pathlib import Path

import openpyxl

SOURCE = "e3faf8af5688994b840e6a3ae378411a00380acacd632ce2eb1db82ce9e8a3e4"


def convert(source, path):
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE:
        raise ValueError("Expected Greenway Hub XLSX from DOI 10.17632/3gms2zvykb.2")
    book = openpyxl.load_workbook(source, read_only=True, data_only=True)
    rows = list(book.active.values)[9:]
    book.close()
    with path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.writer(stream)
        writer.writerow(["timestamp", "inside_c", "outside_c", "flux_w_m2"])
        for date, flux, _, inside, _, outside in rows:
            writer.writerow([date.isoformat(), inside, outside, flux])
    valid = [row for row in rows if all(row[i] not in ("", None) for i in [1, 3, 5])]
    u = math.fsum(float(r[1]) for r in valid) / math.fsum(float(r[3]) - float(r[5]) for r in valid)
    print(len(valid), len(rows), u)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("xlsx", type=Path)
    parser.add_argument("csv", type=Path)
    args = parser.parse_args()
    convert(args.xlsx, args.csv)
