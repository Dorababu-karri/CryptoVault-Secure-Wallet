from pathlib import Path
from typing import List, Dict

RAG_ROOT = Path(__file__).resolve().parent

# Strictly allow-listed documentation files (never read .env, source secrets, or user data)
APPROVED_DOCS = [
    RAG_ROOT / "docs" / "cryptovault_knowledge.md",
]


def chunk_text(text: str, chunk_size: int = 900, overlap: int = 150) -> List[str]:
    cleaned = text.strip()
    if not cleaned:
        return []

    chunks: List[str] = []
    start = 0
    length = len(cleaned)

    while start < length:
        end = min(length, start + chunk_size)
        chunks.append(cleaned[start:end].strip())
        if end >= length:
            break
        start = max(0, end - overlap)

    return chunks


def load_approved_documents() -> List[Dict[str, str]]:
    records: List[Dict[str, str]] = []

    for doc_path in APPROVED_DOCS:
        if not doc_path.exists() or not doc_path.is_file():
            continue

        content = doc_path.read_text(encoding="utf-8", errors="ignore")
        rel_source = str(doc_path.relative_to(RAG_ROOT)).replace("\\", "/")

        for idx, chunk in enumerate(chunk_text(content)):
            records.append(
                {
                    "id": f"{rel_source}::chunk-{idx}",
                    "source": rel_source,
                    "text": chunk,
                }
            )

    return records
