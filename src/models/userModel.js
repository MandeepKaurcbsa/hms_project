const mongoose = require("mongoose");
const generateCustomId = require("../utils/idGenerator"); // Make sure this path points to your idgenerator.js file

const userSchema = new mongoose.Schema({
    // Changed to String to store your formatted ID (e.g., "USER-011")
    _id: {
        type: String
    },
    first_name: {
        type: String,
        required: true,
        trim: true
    },
    last_name: {
        type: String,
        required: true,
        trim: true
    },
    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        unique: true
    },
    password: {
        type: String,
        required: true
    },
    phone: {
        type: String,
        required: true
    },
    profile_img: {
        type: String
    },
    is_verified: {
        type: Boolean,
        default: false
    },
    status: {
        type: String,
        enum: ["active", "inactive", "blocked"],
        default: "active"   //when the user is active 
        //inactive     means soft delete when the user requests for account deletion or the account is deactivated 
        //blocked     means the admin restrictly blocks the user because of the missactivity or something.
    },
    last_login: {
        type: Date
    },
    first_login_at: {
        type: Date,
        default: null
    },
    first_order_coupon_used: {
        type: Boolean,
        default: false
    },
    first_appointment_coupon_used: {
        type: Boolean,
        default: false
    },
    referral_code: {
        type: String,
        unique: true,
        sparse: true,
        trim: true,
        uppercase: true
    },
    referred_by_code: {
        type: String,
        default: ""
    },
    referred_by_user_id: {
        type: String,
        ref: "User",
        default: null
    },
    referral_count: {
        type: Number,
        default: 0
    },
    referral_reward_coupons_available: {
        type: Number,
        default: 0
    },
    referral_reward_coupons_used: {
        type: Number,
        default: 0
    },
    referral_bonus_eligible: {
        type: Boolean,
        default: false
    },
    referral_bonus_used: {
        type: Boolean,
        default: false
    },
    address: {
        type: String
    },
    addresses: [{
        street: { type: String, required: true },
        city: { type: String, required: true },
        state: { type: String, required: true },
        zip_code: { type: String, required: true },
        is_default: { type: Boolean, default: false }
    }]
}, {
    timestamps: true
});

// GENERATE CUSTOM ID USING YOUR UTILITY
userSchema.pre("save", async function () {

    if (!this.isNew) return;

    try {

        this._id = await generateCustomId(
            "userNums",
            "USER",
            "",
            3
        );

    } catch (error) {

        throw error;
    }
});

module.exports = mongoose.model("User", userSchema);
