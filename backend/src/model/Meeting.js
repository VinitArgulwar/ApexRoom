import mongoose from "mongoose";

const meetingSchema = new mongoose.Schema({
    meetingId: {
        type: String,
        required: true,
        unique: true
    },

    title: {
        type: String,
        default: "Quick Meeting",
        trim: true
    },

    hostId: {
        type: String,
        required: true
    },

    hostName: {
        type: String,
        default: "Host",
        trim: true
    },

    participants: [{
        type: String
    }],

    status: {
        type: String,
        enum: ["scheduled", "live", "completed", "cancelled"],
        default: "scheduled"
    },

    startedAt: {
        type: Date,
        default: null
    },

    endedAt: {
        type: Date,
        default: null
    },

    recordingUrl: {
        type: String,
        default: null
    },

    chatLogs: [{
        senderName: { type: String, default: "Participant" },
        message: { type: String, required: true },
        timestamp: { type: Date, default: Date.now }
    }],

    transcript: [{
        speaker: { type: String, default: "Participant" },
        text: { type: String, required: true },
        timestamp: { type: Date, default: Date.now }
    }],

    summaryStatus: {
        type: String,
        enum: ["none", "generating", "completed", "failed"],
        default: "none"
    },

    summary: {
        overview: { type: String, default: "" },
        keyPoints: [{ type: String }],
        decisions: [{ type: String }],
        actionItems: [{
            task: { type: String },
            owner: { type: String, default: "Unassigned" }
        }],
        generatedAt: { type: Date, default: null },
        generator: { type: String, default: "" }
    },

    createdAt: {
        type: Date,
        default: Date.now
    }
});

const Meeting = mongoose.model("Meeting", meetingSchema);

export default Meeting;
