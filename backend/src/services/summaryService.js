function formatDuration(startedAt, endedAt) {
    if (!startedAt || !endedAt) return "Unknown duration";
    const diffMs = Math.max(0, new Date(endedAt).getTime() - new Date(startedAt).getTime());
    const totalSeconds = Math.floor(diffMs / 1000);
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) return `${hours}h ${minutes}m`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
}

function buildConversationLines(meeting) {
    const entries = [];

    for (const item of meeting.transcript || []) {
        entries.push({
            time: new Date(item.timestamp || meeting.createdAt).getTime(),
            source: "speech",
            speaker: item.speaker || "Participant",
            text: item.text?.trim() || ""
        });
    }

    for (const msg of meeting.chatLogs || []) {
        entries.push({
            time: new Date(msg.timestamp || meeting.createdAt).getTime(),
            source: "chat",
            speaker: msg.senderName || "Participant",
            text: msg.message?.trim() || ""
        });
    }

    return entries
        .filter((e) => e.text.length > 0)
        .sort((a, b) => a.time - b.time);
}

function buildExtractiveSummary(meeting) {
    const lines = buildConversationLines(meeting);
    const duration = formatDuration(meeting.startedAt, meeting.endedAt);
    const participantCount = meeting.participants?.length || 1;
    const speechCount = (meeting.transcript || []).length;
    const chatCount = (meeting.chatLogs || []).length;

    const overview =
        lines.length === 0
            ? `Meeting "${meeting.title}" hosted by ${meeting.hostName || "Host"} lasted ${duration} with ${participantCount} participant(s). No spoken transcript or chat messages were recorded.`
            : `Meeting "${meeting.title}" hosted by ${meeting.hostName || "Host"} lasted ${duration} with ${participantCount} participant(s), capturing ${speechCount} spoken line(s) and ${chatCount} chat message(s).`;

    const decisionPattern = /\b(decided|agreed|approved|confirmed|finalized|let's go with|we will use|chosen)\b/i;
    const actionPattern = /\b(action item|todo|to-do|need to|have to|should|will send|will share|will update|will fix|will create|follow up|assign)\b/i;

    const decisions = [];
    const actionItems = [];
    const keyPoints = [];

    for (const entry of lines) {
        const formatted = `${entry.speaker}: ${entry.text}`;
        if (decisionPattern.test(entry.text) && decisions.length < 6) {
            decisions.push(formatted);
        }
        if (actionPattern.test(entry.text) && actionItems.length < 8) {
            actionItems.push({
                task: entry.text,
                owner: entry.speaker
            });
        }
        if (entry.text.split(/\s+/).length >= 4 && keyPoints.length < 6) {
            keyPoints.push(formatted);
        }
    }

    if (keyPoints.length === 0 && lines.length > 0) {
        for (const entry of lines.slice(0, 5)) {
            keyPoints.push(`${entry.speaker}: ${entry.text}`);
        }
    }

    return {
        overview,
        keyPoints,
        decisions,
        actionItems,
        generatedAt: new Date(),
        generator: "built-in"
    };
}

function buildPrompt(meeting, lines) {
    const duration = formatDuration(meeting.startedAt, meeting.endedAt);
    const participantCount = meeting.participants?.length || 1;
    const formattedLines = lines
        .map((l) => `[${l.source.toUpperCase()}] ${l.speaker}: ${l.text}`)
        .join("\n");

    return `You are an expert meeting assistant. Summarize the following meeting into strict JSON with this exact shape:
{
  "overview": "2-4 sentence summary of what happened in the meeting",
  "keyPoints": ["concise bullet points of main topics discussed"],
  "decisions": ["concrete decisions made, or empty array if none"],
  "actionItems": [{ "task": "clear task description", "owner": "person name or Unassigned" }]
}

Meeting Title: ${meeting.title}
Host: ${meeting.hostName || "Host"}
Participants: ${participantCount}
Duration: ${duration}

Conversation Log:
${formattedLines || "(No speech or chat recorded)"}`;
}

async function generateWithGemini(prompt) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: {
                    responseMimeType: "application/json",
                    temperature: 0.3
                }
            })
        }
    );

    if (!response.ok) {
        throw new Error(`Gemini API error: ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return null;

    const parsed = JSON.parse(rawText);
    return {
        overview: parsed.overview || "",
        keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
        actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
        generatedAt: new Date(),
        generator: "gemini"
    };
}

async function generateWithOpenAI(prompt) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return null;

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
            model: "gpt-4o-mini",
            response_format: { type: "json_object" },
            temperature: 0.3,
            messages: [
                { role: "system", content: "Return valid JSON only." },
                { role: "user", content: prompt }
            ]
        })
    });

    if (!response.ok) {
        throw new Error(`OpenAI API error: ${response.status}`);
    }

    const data = await response.json();
    const rawText = data?.choices?.[0]?.message?.content;
    if (!rawText) return null;

    const parsed = JSON.parse(rawText);
    return {
        overview: parsed.overview || "",
        keyPoints: Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [],
        decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
        actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems : [],
        generatedAt: new Date(),
        generator: "openai"
    };
}

export async function generateMeetingSummary(meeting) {
    const lines = buildConversationLines(meeting);
    const prompt = buildPrompt(meeting, lines);

    if (lines.length > 0) {
        try {
            const geminiResult = await generateWithGemini(prompt);
            if (geminiResult) return geminiResult;
        } catch (err) {
            console.error("Gemini summary failed, falling back:", err.message);
        }

        try {
            const openAIResult = await generateWithOpenAI(prompt);
            if (openAIResult) return openAIResult;
        } catch (err) {
            console.error("OpenAI summary failed, falling back:", err.message);
        }
    }

    return buildExtractiveSummary(meeting);
}
