// src/App.jsx - React Frontend for Codebase RAG
import { useState, useRef, useEffect } from 'react';
import './App.css';

const API_BASE = 'http://localhost:5001/api';

function App() {
  const [repoUrl, setRepoUrl] = useState('');
  const [isCloning, setIsCloning] = useState(false);
  const [repoInfo, setRepoInfo] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [expandedSources, setExpandedSources] = useState({});
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Check server status on load
  useEffect(() => {
    fetch(`${API_BASE}/status`)
      .then(res => res.json())
      .then(data => {
        if (data.repo_loaded) {
          setRepoInfo({ repo_name: data.current_repo });
          setMessages([{
            type: 'system',
            content: `Reconnected to "${data.current_repo}". You can continue chatting!`
          }]);
        }
      })
      .catch(() => console.log('Server not available'));
  }, []);

  const handleClone = async () => {
    if (!repoUrl.trim()) return;
    setIsCloning(true);
    setError('');

    try {
      const response = await fetch(`${API_BASE}/clone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repo_url: repoUrl })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to clone repository');
      }

      setRepoInfo(data);
      setMessages([{
        type: 'system',
        content: `Repository "${data.repo_name}" indexed successfully!\n📁 ${data.files_indexed} files processed\n📦 ${data.chunks_created} chunks created\n\nYou can now ask questions about the codebase.`
      }]);
    } catch (err) {
      setError(err.message);
    } finally {
      setIsCloning(false);
    }
  };

  const handleSend = async () => {
    if (!input.trim() || !repoInfo) return;

    const userMessage = { type: 'user', content: input };
    setMessages(prev => [...prev, userMessage]);
    const question = input;
    setInput('');
    setIsLoading(true);

    try {
      const response = await fetch(`${API_BASE}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to get response');
      }

      setMessages(prev => [...prev, {
        type: 'assistant',
        content: data.answer,
        sources: data.sources
      }]);
    } catch (err) {
      setMessages(prev => [...prev, {
        type: 'error',
        content: `Error: ${err.message}`
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const clearChat = async () => {
    try {
      await fetch(`${API_BASE}/clear`, { method: 'POST' });
      setMessages(repoInfo ? [{
        type: 'system',
        content: `Chat cleared. Continue asking about "${repoInfo.repo_name}".`
      }] : []);
    } catch (err) {
      console.error('Failed to clear chat:', err);
    }
  };

  const toggleSources = (idx) => {
    setExpandedSources(prev => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="app">
      <header className="header">
        <div className="logo">
          <span className="logo-icon">⚡</span>
          <div>
            <h1>Codebase RAG</h1>
            <p>Chat with any GitHub repository</p>
          </div>
        </div>
      </header>

      <main className="main">
        {/* Clone Section */}
        <section className="clone-section">
          <h2>🔗 Clone Repository</h2>
          <div className="clone-form">
            <input
              type="text"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="https://github.com/username/repository"
              onKeyPress={(e) => e.key === 'Enter' && handleClone()}
            />
            <button onClick={handleClone} disabled={isCloning || !repoUrl.trim()}>
              {isCloning ? '⏳ Indexing...' : '📥 Clone & Index'}
            </button>
          </div>

          {repoInfo && (
            <div className="repo-info">
              <span className="status-badge">✅ {repoInfo.repo_name}</span>
              {repoInfo.files_indexed && (
                <>
                  <span>{repoInfo.files_indexed} files</span>
                  <span>{repoInfo.chunks_created} chunks</span>
                </>
              )}
            </div>
          )}
        </section>

        {/* Chat Section */}
        <section className="chat-section">
          <div className="chat-header">
            <h2>💬 Chat</h2>
            <button onClick={clearChat} className="clear-btn">🗑️ Clear</button>
          </div>

          <div className="messages">
            {messages.length === 0 && (
              <div className="empty-state">
                <p>👆 Clone a repository to start chatting</p>
              </div>
            )}

            {messages.map((msg, idx) => (
              <div key={idx} className={`message ${msg.type}`}>
                <div className="message-content">
                  <pre>{msg.content}</pre>

                  {msg.sources && msg.sources.length > 0 && (
                    <div className="sources">
                      <button onClick={() => toggleSources(idx)}>
                        📁 {msg.sources.length} sources {expandedSources[idx] ? '▲' : '▼'}
                      </button>

                      {expandedSources[idx] && (
                        <div className="sources-list">
                          {msg.sources.map((src, sIdx) => (
                            <div key={sIdx} className="source-item">
                              <code>{src.path}</code>
                              <p>{src.excerpt}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}

            {isLoading && (
              <div className="message assistant">
                <div className="message-content loading">
                  ⏳ Analyzing codebase...
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="input-area">
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={repoInfo ? "Ask about the codebase..." : "Clone a repository first..."}
              disabled={!repoInfo}
              onKeyPress={(e) => e.key === 'Enter' && handleSend()}
            />
            <button onClick={handleSend} disabled={!repoInfo || !input.trim() || isLoading}>
              📤 Send
            </button>
          </div>
        </section>

        {error && <div className="error">{error}</div>}
      </main>
    </div>
  );
}

export default App;