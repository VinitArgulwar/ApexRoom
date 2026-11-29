import Meeting from "../model/Meeting.js";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { generateMeetingSummary } from "../services/summaryService.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const RECORDINGS_DIR = path.resolve(__dirname, "../../recordings");

export async function createMeeting(req, res) {
    try {
        const { hostId, title, hostName } = req.body;
        if (!hostId) return res.status(400).json({ message: "hostId is required" });

        let meetingId;
        let existingMeeting;
        do {
            meetingId = crypto.randomInt(100000, 1000000).toString();
            existingMeeting = await Meeting.exists({ meetingId });
        } while (existingMeeting);

        const meeting = await Meeting.create({
            meetingId,
            title: title ? title.trim() : "Quick Meeting",
            hostId,
            hostName: hostName ? hostName.trim() : "Host",
            participants: [hostId],
            status: "scheduled"
        });

        res.status(201).json({
            message: "Meeting created successfully",
            meetingId: meeting.meetingId,
            title: meeting.title,
            status: meeting.status,
            meeting
        });
    } catch (error) {
        console.error("Create meeting error:", error);
        res.status(500).json({ message: "Failed to create meeting" });
    }
}

export async function joinMeeting(req, res) {
    try {
        const { meetingId, userId } = req.body;
        if (!meetingId || !userId) return res.status(400).json({ message: "meetingId and userId are required" });

        const meeting = await Meeting.findOne({
            meetingId
        });

        if (!meeting) {
            return res.status(404).json({
                message: "Meeting not found"
            });
        }

        if (["completed", "cancelled"].includes(meeting.status)) {
            return res.status(400).json({ message: `This meeting is ${meeting.status}` });
        }

        if (!meeting.participants.includes(userId)) {
            meeting.participants.push(userId);
        }

        meeting.status = "live";
        if (!meeting.startedAt) meeting.startedAt = new Date();
        await meeting.save();

        res.status(200).json({
            message: "Joined meeting successfully",
            meetingId: meeting.meetingId,
            title: meeting.title,
            status: meeting.status,
            meeting
        });

    } catch (error) {
        console.log(error);

        res.status(500).json({
            message: "Failed to join meeting"
        });
    }
}

export async function getMeeting(req, res) {
    try {
        const meeting = await Meeting.findOne({ meetingId: req.params.meetingId });
        if (!meeting) return res.status(404).json({ message: "Meeting not found" });
        res.json({ meeting });
    } catch (error) {
        res.status(500).json({ message: "Failed to retrieve meeting" });
    }
}

export async function listMeetings(req, res) {
    try {
        const userId = req.query.userId;
        const filter = userId
            ? { $or: [{ hostId: userId }, { participants: userId }] }
            : {};

        const meetings = await Meeting.find(filter).sort({ createdAt: -1 });

        const formattedMeetings = meetings.map((m) => {
            let duration = "—";
            if (m.startedAt && m.endedAt) {
                const diffMs = new Date(m.endedAt) - new Date(m.startedAt);
                const diffMin = Math.max(1, Math.round(diffMs / 60000));
                if (diffMin < 60) {
                    duration = `${diffMin} min`;
                } else {
                    const hrs = Math.floor(diffMin / 60);
                    const mins = diffMin % 60;
                    duration = mins > 0 ? `${hrs} hr ${mins} min` : `${hrs} hr`;
                }
            } else if (m.status === "live") {
                duration = "In progress";
            }

            return {
                id: m._id.toString(),
                code: m.meetingId,
                title: m.title || "Quick Meeting",
                hostId: m.hostId,
                hostName: m.hostName || "Host",
                date: new Date(m.createdAt).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric"
                }),
                time: new Date(m.createdAt).toLocaleTimeString("en-US", {
                    hour: "2-digit",
                    minute: "2-digit"
                }),
                duration,
                participants: m.participants ? m.participants.length : 1,
                status: m.status ? m.status.charAt(0).toUpperCase() + m.status.slice(1) : "Scheduled",
                rawStatus: m.status,
                startedAt: m.startedAt,
                endedAt: m.endedAt,
                createdAt: m.createdAt
            };
        });

        res.json({ meetings: formattedMeetings });
    } catch (error) {
        console.error("List meetings error:", error);
        res.status(500).json({ message: "Failed to retrieve meetings" });
    }
}

async function generateAndSaveSummary(meetingId) {
    try {
        const meeting = await Meeting.findOne({ meetingId });
        if (!meeting) return null;

        const summary = await generateMeetingSummary(meeting);
        meeting.summary = summary;
        meeting.summaryStatus = "completed";
        await meeting.save();
        return meeting;
    } catch (error) {
        console.error("Background summary generation error:", error);
        await Meeting.updateOne(
            { meetingId },
            { summaryStatus: "failed" }
        ).catch(() => {});
        return null;
    }
}

export async function endMeeting(req, res) {
    try {
        const meeting = await Meeting.findOne({ meetingId: req.params.meetingId });
        if (!meeting) return res.status(404).json({ message: "Meeting not found" });
        if (meeting.hostId !== req.body.hostId) return res.status(403).json({ message: "Only the host can end this meeting" });

        if (meeting.status !== "completed") {
            meeting.status = "completed";
            meeting.endedAt = new Date();
            meeting.summaryStatus = "generating";
            await meeting.save();

            generateAndSaveSummary(meeting.meetingId);
        }
        res.json({ message: "Meeting completed", meeting });
    } catch (error) {
        res.status(500).json({ message: "Failed to end meeting" });
    }
}

export async function uploadRecording(req, res) {
    try {
        const { meetingId } = req.params;
        const hostId = req.headers["x-host-id"];

        const meeting = await Meeting.findOne({ meetingId });
        if (!meeting) {
            return res.status(404).json({ message: "Meeting not found" });
        }

        if (!hostId || meeting.hostId !== hostId) {
            return res.status(403).json({ message: "Only the host can save recordings" });
        }

        fs.mkdirSync(RECORDINGS_DIR, { recursive: true });

        const safeMeetingId = String(meetingId).replace(/[^a-zA-Z0-9_-]/g, "");
        const fileName = `apexroom-${safeMeetingId}-${Date.now()}.webm`;
        const filePath = path.join(RECORDINGS_DIR, fileName);

        const writeStream = fs.createWriteStream(filePath);

        req.pipe(writeStream);

        writeStream.on("finish", async () => {
            const recordingUrl = `/recordings/${fileName}`;
            await Meeting.updateOne(
                { meetingId },
                { recordingUrl }
            ).catch((err) => console.error("Failed to save recordingUrl:", err));

            res.status(201).json({
                message: "Recording saved to server",
                fileName,
                url: recordingUrl
            });
        });

        writeStream.on("error", (err) => {
            console.error("Recording write error:", err);
            if (!res.headersSent) {
                res.status(500).json({ message: "Failed to save recording" });
            }
        });

        req.on("error", (err) => {
            console.error("Recording upload stream error:", err);
            writeStream.destroy();
            if (!res.headersSent) {
                res.status(500).json({ message: "Upload stream interrupted" });
            }
        });
    } catch (error) {
        console.error("Upload recording error:", error);
        if (!res.headersSent) {
            res.status(500).json({ message: "Failed to save recording" });
        }
    }
}

export async function listRecordings(req, res) {
    try {
        const { meetingId } = req.params;
        const safeMeetingId = String(meetingId).replace(/[^a-zA-Z0-9_-]/g, "");

        if (!fs.existsSync(RECORDINGS_DIR)) {
            return res.json({ recordings: [] });
        }

        const files = fs.readdirSync(RECORDINGS_DIR)
            .filter((file) => file.startsWith(`apexroom-${safeMeetingId}-`) && file.endsWith(".webm"))
            .sort()
            .reverse()
            .map((file) => ({
                fileName: file,
                url: `/recordings/${file}`
            }));

        res.json({ recordings: files });
    } catch (error) {
        console.error("List recordings error:", error);
        res.status(500).json({ message: "Failed to list recordings" });
    }
}

export async function getMeetingSummary(req, res) {
    try {
        const meeting = await Meeting.findOne({ meetingId: req.params.meetingId });
        if (!meeting) {
            return res.status(404).json({ message: "Meeting not found" });
        }

        if (meeting.status === "completed" && meeting.summaryStatus === "none") {
            meeting.summaryStatus = "generating";
            await meeting.save();
            generateAndSaveSummary(meeting.meetingId);
        }

        res.json({
            meetingId: meeting.meetingId,
            title: meeting.title,
            hostName: meeting.hostName,
            status: meeting.status,
            startedAt: meeting.startedAt,
            endedAt: meeting.endedAt,
            createdAt: meeting.createdAt,
            participantsCount: meeting.participants?.length || 1,
            recordingUrl: meeting.recordingUrl,
            summaryStatus: meeting.summaryStatus,
            summary: meeting.summary,
            chatLogs: meeting.chatLogs || [],
            transcript: meeting.transcript || []
        });
    } catch (error) {
        console.error("Get meeting summary error:", error);
        res.status(500).json({ message: "Failed to retrieve meeting summary" });
    }
}

export async function regenerateMeetingSummary(req, res) {
    try {
        const { meetingId } = req.params;
        const meeting = await Meeting.findOne({ meetingId });
        if (!meeting) {
            return res.status(404).json({ message: "Meeting not found" });
        }

        meeting.summaryStatus = "generating";
        await meeting.save();

        const updated = await generateAndSaveSummary(meetingId);
        if (!updated) {
            return res.status(500).json({ message: "Failed to regenerate summary" });
        }

        res.json({
            message: "Summary regenerated",
            summaryStatus: updated.summaryStatus,
            summary: updated.summary
        });
    } catch (error) {
        console.error("Regenerate summary error:", error);
        res.status(500).json({ message: "Failed to regenerate summary" });
    }
}
