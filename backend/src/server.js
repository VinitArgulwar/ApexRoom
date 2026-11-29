import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { createServer } from "http";
import { Server } from "socket.io";
import connectDB from "./config/db.js";
import meetingRoutes from "./routes/MeetingRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import { RECORDINGS_DIR } from "./controller/meetingcontroller.js";
import Meeting from "./model/Meeting.js";

dotenv.config();

const app = express();
const clientOrigin = process.env.CLIENT_URL || "http://localhost:5173";

app.use(cors({
    origin: true,
    credentials: true
}));
app.use(express.json());
app.use("/recordings", express.static(RECORDINGS_DIR));
app.use("/api/auth", authRoutes);
app.use("/api/meetings", meetingRoutes);

app.get("/", (req, res) => {
    res.json({ message: "Server is running" });
});

const server = createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

io.on("connection", (socket) => {
    // Participant requests to join room
    socket.on("request-to-join", ({ meetingId, userName, userId }) => {
        socket.to(meetingId).emit("join-request", {
            participantSocketId: socket.id,
            userName: userName || "Guest",
            userId,
            meetingId
        });
    });

    // Host accepts participant
    socket.on("accept-join", ({ participantSocketId, meetingId }) => {
        io.to(participantSocketId).emit("join-accepted", { meetingId });
    });

    // Host rejects participant
    socket.on("reject-join", ({ participantSocketId, meetingId }) => {
        io.to(participantSocketId).emit("join-rejected", { meetingId });
    });

    // Participant cancels join request while waiting
    socket.on("cancel-join-request", ({ meetingId }) => {
        socket.to(meetingId).emit("join-request-cancelled", {
            participantSocketId: socket.id
        });
    });

    socket.on("join-room", (payload) => {
        const meetingId = typeof payload === "string" ? payload : payload?.meetingId;
        const userName = typeof payload === "object" ? payload?.userName : "Participant";
        if (!meetingId) return;

        socket.data.meetingId = meetingId;
        socket.data.userName = userName || "Participant";

        socket.join(meetingId);
        socket.to(meetingId).emit("user-joined", {
            userName: socket.data.userName,
            socketId: socket.id
        });
    });

    socket.on("offer", ({ to, meetingId, offer, userName }) => {
        const payload = {
            from: socket.id,
            offer,
            userName: userName || socket.data.userName || "Participant"
        };
        if (to) {
            io.to(to).emit("offer", payload);
        } else if (meetingId) {
            socket.to(meetingId).emit("offer", payload);
        }
    });

    socket.on("answer", ({ to, meetingId, answer, userName }) => {
        const payload = {
            from: socket.id,
            answer,
            userName: userName || socket.data.userName || "Participant"
        };
        if (to) {
            io.to(to).emit("answer", payload);
        } else if (meetingId) {
            socket.to(meetingId).emit("answer", payload);
        }
    });

    socket.on("ice-candidate", ({ to, meetingId, candidate }) => {
        const payload = {
            from: socket.id,
            candidate
        };
        if (to) {
            io.to(to).emit("ice-candidate", payload);
        } else if (meetingId) {
            socket.to(meetingId).emit("ice-candidate", payload);
        }
    });

    socket.on("chat-message", ({ meetingId, userName, message }) => {
        if (!meetingId || typeof message !== "string" || !message.trim()) return;
        const senderName = userName || socket.data.userName || "Participant";
        const cleanMessage = message.trim();
        const timestamp = Date.now();

        socket.to(meetingId).emit("chat-message", {
            id: `${socket.id}-${timestamp}`,
            senderSocketId: socket.id,
            userName: senderName,
            message: cleanMessage,
            timestamp
        });

        Meeting.updateOne(
            { meetingId },
            {
                $push: {
                    chatLogs: {
                        senderName,
                        message: cleanMessage,
                        timestamp: new Date(timestamp)
                    }
                }
            }
        ).catch((err) => console.error("Failed to save chat log:", err));
    });

    socket.on("transcript-chunk", ({ meetingId, speaker, text }) => {
        if (!meetingId || typeof text !== "string" || !text.trim()) return;
        const speakerName = speaker || socket.data.userName || "Participant";
        const cleanText = text.trim();

        Meeting.updateOne(
            { meetingId },
            {
                $push: {
                    transcript: {
                        speaker: speakerName,
                        text: cleanText,
                        timestamp: new Date()
                    }
                }
            }
        ).catch((err) => console.error("Failed to save transcript chunk:", err));
    });

    socket.on("leave-room", (meetingId) => {
        socket.to(meetingId).emit("user-left", { socketId: socket.id });
        socket.to(meetingId).emit("join-request-cancelled", {
            participantSocketId: socket.id
        });
        socket.leave(meetingId);
        if (socket.data.meetingId === meetingId) {
            socket.data.meetingId = null;
        }
    });

    socket.on("camera-status", ({ meetingId, isCameraOff }) => {
        socket.to(meetingId).emit("camera-status", {
            socketId: socket.id,
            isCameraOff
        });
    });

    socket.on("mic-status", ({ meetingId, isMuted }) => {
        socket.to(meetingId).emit("mic-status", {
            socketId: socket.id,
            isMuted
        });
    });

    socket.on("disconnecting", () => {
        // If the user drops out abruptly, inform all rooms they were in
        socket.rooms.forEach((room) => {
            if (room !== socket.id) {
                socket.to(room).emit("user-left");
            }
        });
    });

    socket.on("disconnect", () => {
        if (socket.data.meetingId) {
            socket.to(socket.data.meetingId).emit("user-left", {
                socketId: socket.id
            });
        }
        // Broadcast request cancellation in case waiting participant drops
        io.emit("join-request-cancelled", { participantSocketId: socket.id });
    });
});

connectDB();

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Server running on port ${port}`));
