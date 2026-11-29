import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { apiRequest } from "../api";
import { API_BASE_URL } from "../../config";
import { useAuth } from "../context/AuthContext";
import "./summary.css";

function Summary() {
    const { meetingId } = useParams();
    const { user, logout } = useAuth();
    const navigate = useNavigate();

    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [activeTab, setActiveTab] = useState("transcript");
    const [regenerating, setRegenerating] = useState(false);
    const [copied, setCopied] = useState(false);

    const displayName = user?.name || "Apex User";
    const initials = displayName
        .split(" ")
        .map((n) => n[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

    const handleLogout = () => {
        logout();
        navigate("/login");
    };

    useEffect(() => {
        let isMounted = true;
        let pollTimer = null;

        const fetchSummary = async () => {
            try {
                const res = await apiRequest(`/api/meetings/${meetingId}/summary`);
                if (!isMounted) return;
                setData(res);
                setLoading(false);

                if (res.summaryStatus === "generating") {
                    pollTimer = setTimeout(fetchSummary, 2000);
                }
            } catch (err) {
                if (!isMounted) return;
                setError(err.message || "Failed to load meeting summary.");
                setLoading(false);
            }
        };

        fetchSummary();

        return () => {
            isMounted = false;
            if (pollTimer) clearTimeout(pollTimer);
        };
    }, [meetingId]);

    const handleRegenerate = async () => {
        setRegenerating(true);
        try {
            const res = await apiRequest(`/api/meetings/${meetingId}/summary/regenerate`, {
                method: "POST"
            });
            setData((prev) => ({
                ...prev,
                summaryStatus: res.summaryStatus,
                summary: res.summary
            }));
        } catch (err) {
            setError(err.message || "Unable to regenerate summary.");
        } finally {
            setRegenerating(false);
        }
    };

    const handleCopyMarkdown = () => {
        if (!data) return;
        const summary = data.summary || {};
        const md = [
            `# ${data.title || "Meeting Summary"} (#${data.meetingId})`,
            ``,
            `## Overview`,
            summary.overview || "No overview available.",
            ``,
            `## Key Points`,
            ...(summary.keyPoints?.length ? summary.keyPoints.map((p) => `- ${p}`) : ["- None"]),
            ``,
            `## Decisions`,
            ...(summary.decisions?.length ? summary.decisions.map((d) => `- ${d}`) : ["- None"]),
            ``,
            `## Action Items`,
            ...(summary.actionItems?.length
                ? summary.actionItems.map((a) => `- [ ] ${a.task} (${a.owner || "Unassigned"})`)
                : ["- None"])
        ].join("\n");

        navigator.clipboard.writeText(md);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
    };

    const summary = data?.summary || {};
    const transcript = data?.transcript || [];
    const chatLogs = data?.chatLogs || [];

    return (
        <div className="summary-layout">
            {/* Uniform App Sidebar */}
            <aside className="summary-sidebar">
                <div className="summary-logo">
                    <div className="summary-logo-mark">A</div>
                    <span>ApexRoom</span>
                </div>

                <nav className="summary-nav">
                    <Link to="/dashboard" className="summary-nav-item">
                        <span>◫</span> Dashboard
                    </Link>
                    <Link to="/new" className="summary-nav-item">
                        <span>＋</span> New Meeting
                    </Link>
                    <Link to="/join" className="summary-nav-item">
                        <span>⇥</span> Join Meeting
                    </Link>
                    <Link to="/history" className="summary-nav-item active">
                        <span>◷</span> History
                    </Link>
                </nav>

                <div className="summary-sidebar-bottom">
                    <button
                        type="button"
                        className="summary-nav-item logout"
                        onClick={handleLogout}
                    >
                        <span>↪</span> Log out
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <main className="summary-main">
                {/* Top Navigation Bar */}
                <div className="summary-topbar">
                    <button
                        type="button"
                        className="summary-back-btn"
                        onClick={() => navigate("/history")}
                    >
                        ← Back to History
                    </button>

                    <div className="summary-user-chip">
                        <div className="summary-avatar">{initials}</div>
                        <div className="summary-user-info">
                            <strong>{displayName}</strong>
                            <small>Meeting Summary</small>
                        </div>
                    </div>
                </div>

                {loading ? (
                    <div className="summary-state-card">
                        <div className="summary-spinner"></div>
                        <h2>Loading Meeting Summary...</h2>
                        <p>Fetching transcript, chat logs, and summary for room #{meetingId}</p>
                    </div>
                ) : error ? (
                    <div className="summary-state-card">
                        <h2>Unable to Load Summary</h2>
                        <p>{error}</p>
                        <div className="summary-state-actions">
                            <Link to="/history" className="summary-primary-btn">
                                ← Back to History
                            </Link>
                            <Link to="/dashboard" className="summary-secondary-btn">
                                Go to Dashboard
                            </Link>
                        </div>
                    </div>
                ) : (
                    <div className="summary-container">
                        <header className="summary-header">
                            <div>
                                <div className="summary-breadcrumbs">
                                    <Link to="/dashboard">Dashboard</Link>
                                    <span>/</span>
                                    <Link to="/history">History</Link>
                                    <span>/</span>
                                    <span>#{data.meetingId}</span>
                                </div>
                                <h1>{data.title || "Meeting Summary"}</h1>
                                <div className="summary-meta">
                                    <span>
                                        Host: <strong>{data.hostName || "Host"}</strong>
                                    </span>
                                    <span>•</span>
                                    <span>{data.participantsCount || 1} participant(s)</span>
                                    {summary.generator && (
                                        <>
                                            <span>•</span>
                                            <span className="generator-pill">
                                                {summary.generator === "built-in"
                                                    ? "Smart Summary"
                                                    : `AI (${summary.generator})`}
                                            </span>
                                        </>
                                    )}
                                </div>
                            </div>

                            <div className="summary-header-actions">
                                <button
                                    type="button"
                                    className="summary-secondary-btn"
                                    onClick={handleCopyMarkdown}
                                >
                                    {copied ? "✓ Copied" : "Copy Markdown"}
                                </button>
                                <button
                                    type="button"
                                    className="summary-primary-btn"
                                    onClick={handleRegenerate}
                                    disabled={regenerating || data.summaryStatus === "generating"}
                                >
                                    {regenerating || data.summaryStatus === "generating"
                                        ? "Generating..."
                                        : "Regenerate"}
                                </button>
                            </div>
                        </header>

                        {data.summaryStatus === "generating" && (
                            <div className="summary-banner">
                                Generating meeting summary from transcript and chat logs...
                            </div>
                        )}

                        <section className="summary-grid">
                            <div className="summary-card overview-card">
                                <h2>Overview</h2>
                                <p>{summary.overview || "No summary generated yet."}</p>
                            </div>

                            <div className="summary-card">
                                <h2>Key Points</h2>
                                {summary.keyPoints?.length > 0 ? (
                                    <ul className="summary-list">
                                        {summary.keyPoints.map((point, idx) => (
                                            <li key={idx}>{point}</li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="summary-muted">No key points captured.</p>
                                )}
                            </div>

                            <div className="summary-card">
                                <h2>Decisions</h2>
                                {summary.decisions?.length > 0 ? (
                                    <ul className="summary-list">
                                        {summary.decisions.map((decision, idx) => (
                                            <li key={idx}>{decision}</li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="summary-muted">No explicit decisions detected.</p>
                                )}
                            </div>

                            <div className="summary-card">
                                <h2>Action Items</h2>
                                {summary.actionItems?.length > 0 ? (
                                    <ul className="action-items-list">
                                        {summary.actionItems.map((item, idx) => (
                                            <li key={idx}>
                                                <span className="action-task">{item.task}</span>
                                                <span className="action-owner">
                                                    {item.owner || "Unassigned"}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="summary-muted">No action items detected.</p>
                                )}
                            </div>
                        </section>

                        {data.recordingUrl && (
                            <section className="summary-card recording-card">
                                <h2>Meeting Recording</h2>
                                <video
                                    src={`${API_BASE_URL}${data.recordingUrl}`}
                                    controls
                                    className="summary-recording-player"
                                />
                            </section>
                        )}

                        <section className="summary-card logs-card">
                            <div className="logs-header">
                                <div className="logs-tabs">
                                    <button
                                        type="button"
                                        className={`logs-tab ${activeTab === "transcript" ? "active" : ""}`}
                                        onClick={() => setActiveTab("transcript")}
                                    >
                                        Spoken Transcript ({transcript.length})
                                    </button>
                                    <button
                                        type="button"
                                        className={`logs-tab ${activeTab === "chat" ? "active" : ""}`}
                                        onClick={() => setActiveTab("chat")}
                                    >
                                        Room Chat ({chatLogs.length})
                                    </button>
                                </div>
                            </div>

                            <div className="logs-body">
                                {activeTab === "transcript" ? (
                                    transcript.length > 0 ? (
                                        transcript.map((entry, idx) => (
                                            <div key={idx} className="log-row">
                                                <span className="log-speaker">{entry.speaker}</span>
                                                <span className="log-text">{entry.text}</span>
                                                <span className="log-time">
                                                    {new Date(entry.timestamp).toLocaleTimeString([], {
                                                        hour: "2-digit",
                                                        minute: "2-digit"
                                                    })}
                                                </span>
                                            </div>
                                        ))
                                    ) : (
                                        <p className="summary-muted">
                                            No spoken transcript was captured for this meeting.
                                        </p>
                                    )
                                ) : chatLogs.length > 0 ? (
                                    chatLogs.map((msg, idx) => (
                                        <div key={idx} className="log-row">
                                            <span className="log-speaker">{msg.senderName}</span>
                                            <span className="log-text">{msg.message}</span>
                                            <span className="log-time">
                                                {new Date(msg.timestamp).toLocaleTimeString([], {
                                                    hour: "2-digit",
                                                    minute: "2-digit"
                                                })}
                                            </span>
                                        </div>
                                    ))
                                ) : (
                                    <p className="summary-muted">
                                        No chat messages were sent during this meeting.
                                    </p>
                                )}
                            </div>
                        </section>
                    </div>
                )}
            </main>
        </div>
    );
}

export default Summary;
