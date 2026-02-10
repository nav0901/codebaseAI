import os
import shutil
import subprocess
from pathlib import Path
from flask import Flask, request, jsonify
from flask_cors import CORS
from dotenv import load_dotenv

from langchain.docstore.document import Document
from langchain.text_splitter import RecursiveCharacterTextSplitter
from langchain_openai import OpenAIEmbeddings, ChatOpenAI
from langchain_community.vectorstores import FAISS
from langchain.chains import ConversationalRetrievalChain

load_dotenv()

app = Flask(__name__)
CORS(app, resources={r"/api/*": {"origins": "*"}})  # Allow all origins for /api/

# Global state
vectorstore = None
rag_chain = None
chat_history = []
current_repo = None

WORKDIR = Path("./repos")
WORKDIR.mkdir(exist_ok=True)

INCLUDE_EXTS = {
    ".py", ".js", ".ts", ".tsx", ".jsx", ".html", ".css", ".json", ".xml",
    ".md", ".yml", ".yaml", ".cls", ".apex", ".soql", ".lwc", ".trigger",
    ".java", ".go", ".rs", ".rb", ".php", ".vue", ".svelte", ".sql"
}
EXCLUDE_DIRS = {
    ".git", "node_modules", "dist", "build", ".sfdx", ".sf", ".cache",
    ".force", "coverage", ".github", ".husky", ".vscode", "__pycache__",
    "venv", ".env", ".idea", "target", "bin", "obj"
}
EXCLUDE_FILES = {"package-lock.json", "yarn.lock", "pnpm-lock.yaml"}
EXCLUDE_SUFFIXES = {".min.js", ".map", ".png", ".jpg", ".jpeg", ".svg", ".gif", ".ico", ".pdf", ".zip"}

LANG_MAP = {
    ".py": "python", ".js": "javascript", ".ts": "typescript", ".tsx": "typescriptx",
    ".jsx": "javascriptx", ".html": "html", ".css": "css", ".json": "json",
    ".xml": "xml", ".md": "markdown", ".yml": "yaml", ".yaml": "yaml",
    ".cls": "apex", ".apex": "apex", ".java": "java", ".go": "go", ".rs": "rust"
}


def iter_project_files(root: Path):
    for p in root.rglob("*"):
        if not p.is_file():
            continue
        if any(part in EXCLUDE_DIRS for part in p.parts):
            continue
        if p.name in EXCLUDE_FILES:
            continue
        if p.suffix.lower() in EXCLUDE_SUFFIXES:
            continue
        if p.suffix.lower() in INCLUDE_EXTS:
            yield p


def guess_lang(path: Path):
    return LANG_MAP.get(path.suffix.lower(), "text")


def clone_and_index_repo(repo_url: str):
    global vectorstore, rag_chain, current_repo, chat_history
    
    repo_name = repo_url.rstrip("/").split("/")[-1].replace(".git", "")
    repo_dir = WORKDIR / repo_name
    
    shutil.rmtree(repo_dir, ignore_errors=True)
    subprocess.check_call(["git", "clone", "--depth", "1", repo_url, str(repo_dir)])
    
    files = list(iter_project_files(repo_dir))
    
    docs = []
    for f in files:
        try:
            t = f.read_text(encoding="utf-8", errors="ignore")
            if t.strip():
                docs.append(Document(
                    page_content=t,
                    metadata={"path": str(f.relative_to(repo_dir)), "language": guess_lang(f)}
                ))
        except Exception as e:
            print(f"Skip: {f} - {e}")
    
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=800, chunk_overlap=100,
        separators=["\nclass ", "\nfunction ", "\ndef ", "\n\n", "\n", " ", ""]
    )
    
    chunks = []
    for d in docs:
        for ch in splitter.split_text(d.page_content):
            if ch.strip():
                chunks.append(Document(page_content=ch, metadata=d.metadata))
    
    embeddings = OpenAIEmbeddings(model="text-embedding-3-small")
    vectorstore = FAISS.from_documents(chunks, embeddings)
    
    chat_llm = ChatOpenAI(model="gpt-4o-mini", temperature=0)
    retriever = vectorstore.as_retriever(search_kwargs={"k": 8})
    rag_chain = ConversationalRetrievalChain.from_llm(
        llm=chat_llm, retriever=retriever,
        condense_question_llm=chat_llm, return_source_documents=True
    )
    
    current_repo = repo_name
    chat_history = []
    
    return {"repo_name": repo_name, "files_indexed": len(files), "chunks_created": len(chunks)}


@app.route("/api/clone", methods=["POST"])
def clone_repo():
    try:
        data = request.json
        repo_url = data.get("repo_url")
        if not repo_url:
            return jsonify({"error": "No repository URL provided"}), 400
        result = clone_and_index_repo(repo_url)
        return jsonify({"success": True, "message": f"Indexed {result['repo_name']}", **result})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/chat", methods=["POST"])
def chat():
    global chat_history
    try:
        if not rag_chain:
            return jsonify({"error": "No repository indexed. Clone a repo first."}), 400
        
        question = request.json.get("question")
        if not question:
            return jsonify({"error": "No question provided"}), 400
        
        result = rag_chain({"question": question, "chat_history": chat_history})
        chat_history.append((question, result["answer"]))
        if len(chat_history) > 10:
            chat_history = chat_history[-10:]
        
        sources = [{"path": d.metadata.get("path"), "excerpt": d.page_content[:200]} 
                   for d in result["source_documents"]]
        
        return jsonify({"answer": result["answer"], "sources": sources, "repo": current_repo})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/clear", methods=["POST"])
def clear_history():
    global chat_history
    chat_history = []
    return jsonify({"success": True})


@app.route("/api/status", methods=["GET"])
def status():
    return jsonify({"repo_loaded": current_repo is not None, "current_repo": current_repo})


if __name__ == "__main__":
    app.run(debug=True, host="0.0.0.0", port=5001)