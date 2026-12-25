//userModel -> userController
//The logic area

const User = require("../models/userModel");
const OTP = require("../models/otpModel");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const cloudinary = require("../config/cloudinary");
const { getUserCouponEligibility, computeRefer5Milestones } = require("../services/couponService");
const { sendVerificationOtpEmail } = require("../services/emailService");

function buildReferralCode(userId, firstName = "") {
    const cleanName = String(firstName || "MP").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 4) || "MEDI";
    const cleanId = String(userId || "").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(-4) || "100";
    const rand = Math.random().toString(36).substring(2, 5).toUpperCase();
    return `${cleanName}${cleanId}${rand}`;
}

async function ensureUserReferralCode(user) {
    if (!user) return "";
    if (user.referral_code) return user.referral_code;
    for (let attempt = 0; attempt < 5; attempt++) {
        const candidate = buildReferralCode(user._id, user.first_name);
        const exists = await User.exists({ referral_code: candidate });
        if (!exists) {
            user.referral_code = candidate;
            await User.updateOne({ _id: user._id }, { $set: { referral_code: candidate } });
            return candidate;
        }
    }
    const fallback = `MEDI${Date.now().toString(36).toUpperCase().slice(-6)}`;
    user.referral_code = fallback;
    await User.updateOne({ _id: user._id }, { $set: { referral_code: fallback } });
    return fallback;
}

async function linkReferralCodeToUser(newUser, rawReferralCode) {
    const code = String(rawReferralCode || "").trim().toUpperCase();
    if (!code || !newUser || newUser.referred_by_user_id) return false;
    const referrer = await User.findOne({ referral_code: code });
    if (!referrer || String(referrer._id) === String(newUser._id)) return false;

    newUser.referred_by_code = referrer.referral_code;
    newUser.referred_by_user_id = referrer._id;
    newUser.referral_bonus_eligible = true;

    const updatedReferrer = await User.findByIdAndUpdate(
        referrer._id,
        { $inc: { referral_count: 1 } },
        { returnDocument: 'after' }
    );
    if (updatedReferrer && updatedReferrer.referral_count > 0 && updatedReferrer.referral_count % 5 === 0) {
        await User.findByIdAndUpdate(referrer._id, {
            $inc: { referral_reward_coupons_available: 1 }
        });
    }
    return true;
}

//register user
exports.registerUser = async (req, res) => {

    try {

        const { first_name, last_name, email, password, phone, profile_img, address, status, is_verified, referral_code } = req.body;
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

        //check existing user
        const userExists = await User.findOne({ email: normalizedEmail });

        if (userExists) {
            return res.status(400).json({
                message: "User already Exists"
            });
        }

        const normalizedRefCode = String(referral_code || "").trim().toUpperCase();
        if (normalizedRefCode) {
            const validReferrer = await User.findOne({ referral_code: normalizedRefCode }).select("_id").lean();
            if (!validReferrer) {
                return res.status(400).json({
                    message: "Invalid refer code. Please check the code or uncheck the refer code box."
                });
            }
        }

        //hash password
        const hashPassword = await bcrypt.hash(password, 10);

        //create user
        const user = await User.create({
            first_name,
            last_name,
            email: normalizedEmail,
            password: hashPassword,
            phone,
            profile_img,
            address,
            status,
            is_verified
        });

        await ensureUserReferralCode(user);
        if (normalizedRefCode) {
            const linked = await linkReferralCodeToUser(user, normalizedRefCode);
            if (linked) await user.save();
        }

        const token = jwt.sign(
            { id: user._id, role: "user" },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );

        res.status(201).json({
            message: "User Created Successfully",
            _id: user._id,
            token,
            user: {
                id: user._id,
                first_name: user.first_name,
                last_name: user.last_name,
                email: user.email,
                referral_code: user.referral_code,
                referral_bonus_eligible: user.referral_bonus_eligible
            }
        });

    } catch (error) {

        res.status(500).json({
            message: "Error registering User",
            error: error.message
        });

    }
};

//user login
exports.loginUser = async (req, res) => {
    try {
        const { email, password, referral_code } = req.body;
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

        //check if user is there or not
        const user = await User.findOne({ email: normalizedEmail });
        if (!user) {
            return res.status(400).json({ message: "Invalid email or password" });
        }

        //compare passsword
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: "Invalid email or password" });
        }

        if (user.status === "inactive") {
            return res.status(403).json({
                message: "Account is inactive. Please contact admin."
            });
        }

        if (user.status === "blocked") {
            return res.status(403).json({
                message: "Account has been blocked by admin."
            });
        }

        // update last login & record first login
        const isFirstLogin = !user.last_login;
        if (!user.first_login_at) {
            user.first_login_at = new Date();
        }
        await ensureUserReferralCode(user);
        if (isFirstLogin && referral_code && !user.referred_by_user_id) {
            await linkReferralCodeToUser(user, referral_code);
        }
        user.last_login = new Date();
        await user.save();

        const couponEligibility = await getUserCouponEligibility(user._id);

        //generates token 
        const token = jwt.sign(
            {
                id: user._id,
                role: "user"
            },
            process.env.JWT_SECRET,
            { expiresIn: "1d" }
        );

        res.json({
            success: true,
            message: "Login Successful",
            token,
            is_first_login: isFirstLogin,
            coupon_eligibility: couponEligibility,
            user: {
                id: user._id,
                first_name: user.first_name,
                last_name: user.last_name,
                email: user.email,
                profile_img: user.profile_img || "",
                referral_code: user.referral_code
            }
        });

    } catch (error) {
        res.status(500).json({
            message: "Error logging in",
            error: error.message
        });
    }
};

//get user profile (single user that admin can fetch)
exports.getSingleUser = async (req, res) => {
    try {
        const user = await User.findById(req.params.id).select("-password");
        if (!user) {
            return res.status(400).json({ message: "User Not Found" });
        }

        res.json(user);

    } catch (error) {
        res.status(500).json({
            message: "Error fetching profile",
            error: error.message
        });
    }
};

//get user profile (logged in user can view their profile)
exports.getUserProfile = async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select("-password -last_login");

        if (!user) {
            return res.status(400).json({
                message: "User not found"
            });
        }

        await ensureUserReferralCode(user);

        res.status(200).json({
            message: "User fetched successfully",
            user
        })
    } catch (error) {
        res.status(500).json({
            message: "Error fetching user",
            error: error.message
        });
    }
};

//get all users (admin can access)
exports.getAllUsers = async (req, res) => {
    try {
        const users = await User.find().select("-password");

        res.status(200).json({
            message: "Users fetched successfully",
            totalUsers: users.length,
            users
        })
    } catch (error) {
        res.status(500).json({
            message: "Error fetching users",
            error: error.message
        });
    }
};

// Get all users with their patients (admin)
exports.getAllUsersWithPatients = async (req, res) => {
    try {
        const Patient = require("../models/patientModel");

        const users = await User.find().select("-password").lean();
        const userIds = users.map(u => u._id.toString());
        const allPatients = await Patient.find({ user_id: { $in: userIds } }).lean();

        const patientMap = {};
        allPatients.forEach(p => {
            const uid = p.user_id ? p.user_id.toString() : '';
            if (!patientMap[uid]) patientMap[uid] = [];
            patientMap[uid].push(p);
        });

        const usersWithPatients = users.map(user => ({
            ...user,
            patients: patientMap[user._id.toString()] || []
        }));

        res.status(200).json({
            message: "Users with patients fetched successfully",
            total: usersWithPatients.length,
            users: usersWithPatients
        });
    } catch (error) {
        res.status(500).json({
            message: "Error fetching users with patients",
            error: error.message
        });
    }
};

//update user profile 
exports.updateUser = async (req, res) => {
    try {
        const {
            first_name,
            last_name,
            address,
            profile_img
        } = req.body;

        const updateFields = {};
        if (first_name !== undefined) updateFields.first_name = first_name;
        if (last_name !== undefined) updateFields.last_name = last_name;
        if (address !== undefined) updateFields.address = address;

        if (req.file) {
            const b64 = Buffer.from(req.file.buffer).toString("base64");
            const dataURI = "data:" + req.file.mimetype + ";base64," + b64;
            try {
                const result = await cloudinary.uploader.upload(dataURI, { folder: "medipulse/users" });
                updateFields.profile_img = result.secure_url;
            } catch (imgErr) {
                console.error("Cloudinary user profile_img upload error:", imgErr.message);
                updateFields.profile_img = dataURI;
            }
        } else if (profile_img !== undefined) {
            updateFields.profile_img = profile_img;
        }

        const updatedUser = await User.findByIdAndUpdate(
            //user.id tells about the user id which has logged in
            req.user.id,
            updateFields,
            {
                returnDocument: 'after',
                runValidators: true
            }
        ).select("-password -last_login");

        if (!updatedUser) {
            return res.status(400).json({
                message: "User not found"
            });
        }

        res.status(200).json({
            message: "User updated successfully",
            updatedUser
        });

    } catch (error) {
        res.status(500).json({
            message: "Error updating user's profile",
            error: error.message
        });
    }
};


// Inactivate User (Soft Delete)
exports.inactivateUser = async (req, res) => {
    try {

        const user = await User.findByIdAndUpdate(
            req.params.id,
            { status: "inactive" },
            { returnDocument: 'after' }
        ).select("-password");

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        res.status(200).json({
            message: "User account inactivated successfully",
            user
        });

    } catch (error) {
        res.status(500).json({
            message: "Error inactivating user",
            error: error.message
        });
    }
};

// Block User
exports.blockUser = async (req, res) => {
    try {

        const user = await User.findByIdAndUpdate(
            req.params.id,
            { status: "blocked" },
            { returnDocument: 'after' }
        ).select("-password");

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        res.status(200).json({
            message: "User account blocked successfully",
            user
        });

    } catch (error) {
        res.status(500).json({
            message: "Error blocking user",
            error: error.message
        });
    }
};

// Activate User  //this logic reactivates the blocked or inactivated user 
exports.activateUser = async (req, res) => {
    try {

        const user = await User.findByIdAndUpdate(
            req.params.id,
            { status: "active" },
            { returnDocument: 'after' }
        ).select("-password");

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        res.status(200).json({
            message: "User account activated successfully",
            user
        });

    } catch (error) {
        res.status(500).json({
            message: "Error activating user",
            error: error.message
        });
    }
};

// Send OTP
exports.sendOtp = async (req, res) => {
    try {
        const { email } = req.body;
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

        if (!normalizedEmail) {
            return res.status(400).json({ message: "Email is required" });
        }

        // Generate a 6 digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        // Save OTP to database
        await OTP.create({
            email: normalizedEmail,
            otp
        });

        // Send verification email via Brevo HTTP API (Render-safe) with SMTP fallback
        await sendVerificationOtpEmail({ to: normalizedEmail, otp });

        res.status(200).json({ message: "OTP sent successfully" });
    } catch (error) {
        console.error("[sendOtp] Failed to send OTP email:", error.message);
        res.status(500).json({
            message: "Error sending OTP",
            error: error.message
        });
    }
};

// Verify OTP
exports.verifyOtp = async (req, res) => {
    try {
        const { email, otp } = req.body;
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        const normalizedOtp = typeof otp === "string" ? otp.trim() : String(otp || "").trim();

        if (!normalizedEmail || !normalizedOtp) {
            return res.status(400).json({ message: "Email and OTP are required" });
        }

        // Find the most recent OTP for this email
        const otpRecord = await OTP.findOne({ email: normalizedEmail }).sort({ createdAt: -1 });

        if (!otpRecord) {
            return res.status(400).json({ message: "OTP not found or has expired" });
        }

        if (otpRecord.otp !== normalizedOtp) {
            return res.status(400).json({ message: "Invalid OTP" });
        }

        // Delete the OTP after successful verification so it can't be reused
        await OTP.deleteOne({ _id: otpRecord._id });

        // Mark user email as verified
        await User.findOneAndUpdate({ email: normalizedEmail }, { is_verified: true });

        res.status(200).json({ message: "OTP verified successfully" });
    } catch (error) {
        res.status(500).json({
            message: "Error verifying OTP",
            error: error.message
        });
    }
};

// Reset Password
exports.resetPassword = async (req, res) => {
    try {
        const { email, otp, newPassword } = req.body;
        const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
        const normalizedOtp = typeof otp === "string" ? otp.trim() : String(otp || "").trim();

        if (!normalizedEmail || !normalizedOtp || !newPassword) {
            return res.status(400).json({ message: "Email, OTP, and new password are required" });
        }

        // Verify the OTP
        const otpRecord = await OTP.findOne({ email: normalizedEmail }).sort({ createdAt: -1 });

        if (!otpRecord) {
            return res.status(400).json({ message: "OTP not found or has expired" });
        }

        if (otpRecord.otp !== normalizedOtp) {
            return res.status(400).json({ message: "Invalid OTP" });
        }

        // Find user
        const user = await User.findOne({ email: normalizedEmail });
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Hash new password
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(newPassword, salt);

        // Update password
        user.password = hashedPassword;
        await user.save();

        // Delete the used OTP
        await OTP.deleteOne({ _id: otpRecord._id });

        res.status(200).json({ message: "Password reset successfully" });
    } catch (error) {
        res.status(500).json({
            message: "Error resetting password",
            error: error.message
        });
    }
};

// Address CRUD controllers
exports.getUserAddresses = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        // Migrate legacy signup address if addresses list is empty and user.address is present
        if ((!user.addresses || user.addresses.length === 0) && user.address && user.address.trim()) {
            const parts = user.address.split(',').map(p => p.trim());
            let street = user.address;
            let city = 'N/A';
            let state = 'N/A';
            let zip_code = '000000';
            
            if (parts.length >= 4) {
                zip_code = parts.pop();
                state = parts.pop();
                city = parts.pop();
                street = parts.join(', ');
            } else if (parts.length === 3) {
                state = parts.pop();
                city = parts.pop();
                street = parts[0];
            } else if (parts.length === 2) {
                city = parts.pop();
                street = parts[0];
            }

            user.addresses.push({
                street,
                city,
                state,
                zip_code,
                is_default: true
            });
            await user.save();
        }

        res.status(200).json({ success: true, addresses: user.addresses || [] });
    } catch (error) {
        console.error('Error fetching addresses:', error);
        res.status(500).json({ success: false, message: "Error fetching addresses", error: error.message });
    }
};

exports.addUserAddress = async (req, res) => {
    try {
        const { street, city, state, zip_code, is_default } = req.body;
        if (!street || !city || !state || !zip_code) {
            return res.status(400).json({ success: false, message: "All fields are required" });
        }

        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        const shouldBeDefault = user.addresses.length === 0 ? true : is_default;

        if (shouldBeDefault) {
            user.addresses.forEach(a => a.is_default = false);
            user.address = `${street}, ${city}, ${state}, ${zip_code}`;
        }

        user.addresses.push({
            street,
            city,
            state,
            zip_code,
            is_default: shouldBeDefault
        });

        await user.save();
        res.status(201).json({ success: true, message: "Address added successfully", addresses: user.addresses });
    } catch (error) {
        console.error('Error adding address:', error);
        res.status(500).json({ success: false, message: "Error adding address", error: error.message });
    }
};

exports.updateUserAddress = async (req, res) => {
    try {
        const { addressId } = req.params;
        const { street, city, state, zip_code, is_default } = req.body;

        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        const addr = user.addresses.id(addressId);
        if (!addr) {
            return res.status(404).json({ success: false, message: "Address not found" });
        }

        if (street !== undefined) addr.street = street;
        if (city !== undefined) addr.city = city;
        if (state !== undefined) addr.state = state;
        if (zip_code !== undefined) addr.zip_code = zip_code;

        if (is_default) {
            user.addresses.forEach(a => a.is_default = false);
            addr.is_default = true;
            user.address = `${addr.street}, ${addr.city}, ${addr.state}, ${addr.zip_code}`;
        } else if (addr.is_default && user.addresses.length > 1) {
            addr.is_default = false;
            const other = user.addresses.find(a => a._id.toString() !== addressId);
            if (other) {
                other.is_default = true;
                user.address = `${other.street}, ${other.city}, ${other.state}, ${other.zip_code}`;
            }
        }

        await user.save();
        res.status(200).json({ success: true, message: "Address updated successfully", addresses: user.addresses });
    } catch (error) {
        console.error('Error updating address:', error);
        res.status(500).json({ success: false, message: "Error updating address", error: error.message });
    }
};

exports.deleteUserAddress = async (req, res) => {
    try {
        const { addressId } = req.params;
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }

        const addr = user.addresses.id(addressId);
        if (!addr) {
            return res.status(404).json({ success: false, message: "Address not found" });
        }

        const wasDefault = addr.is_default;
        user.addresses.pull(addressId);

        if (wasDefault && user.addresses.length > 0) {
            user.addresses[0].is_default = true;
            const def = user.addresses[0];
            user.address = `${def.street}, ${def.city}, ${def.state}, ${def.zip_code}`;
        } else if (user.addresses.length === 0) {
            user.address = "";
        }

        await user.save();
        res.status(200).json({ success: true, message: "Address deleted successfully", addresses: user.addresses });
    } catch (error) {
        console.error('Error deleting address:', error);
        res.status(500).json({ success: false, message: "Error deleting address", error: error.message });
    }
};

// Get logged in user's referral details & progress toward 5-friend 10% cart reward
exports.getMyReferralInfo = async (req, res) => {
    try {
        const user = await User.findById(req.user.id);
        if (!user) {
            return res.status(404).json({ success: false, message: "User not found" });
        }
        const referralCode = await ensureUserReferralCode(user);

        const [referredUsers, milestoneInfo, eligibility] = await Promise.all([
            User.find({ referred_by_user_id: String(user._id) })
                .select("first_name last_name createdAt")
                .sort({ createdAt: -1 })
                .lean(),
            computeRefer5Milestones(user._id, user),
            getUserCouponEligibility(user._id),
        ]);

        const referralCount = milestoneInfo.referralCount;
        const currentUsed = Number(user.referral_reward_coupons_used || 0);
        const syncedRewardsAvailable = milestoneInfo.activeRounds.length;
        if (
            Number(user.referral_count || 0) !== referralCount ||
            Number(user.referral_reward_coupons_available || 0) !== syncedRewardsAvailable
        ) {
            user.referral_count = referralCount;
            user.referral_reward_coupons_available = syncedRewardsAvailable;
            await user.save();
        }

        const mod = milestoneInfo.progressInCurrentRound;
        const friendsNeededForNextReward = milestoneInfo.friendsNeededForNextRound;

        res.status(200).json({
            success: true,
            referralCode,
            referralCount,
            targetPerReward: 5,
            currentCycleCount: mod,
            currentRoundNumber: milestoneInfo.nextRoundNumber,
            friendsNeededForNextReward,
            rewardsAvailable: syncedRewardsAvailable,
            rewardsUsed: currentUsed,
            activeRewardExpiresAt: eligibility.referralRewardExpiresAt || null,
            referredByCode: user.referred_by_code || "",
            referralBonusEligible: Boolean(eligibility.referralBonusEligible),
            referralBonusCode: eligibility.referralBonusCode || "REF5",
            referralBonusExpiresAt: eligibility.referralBonusExpiresAt || null,
            referredUsers: referredUsers.map((u) => ({
                name: `${u.first_name || ""} ${u.last_name ? u.last_name[0] + "." : ""}`.trim() || "MediPulse User",
                joinedAt: u.createdAt
            }))
        });
    } catch (error) {
        console.error("Error fetching referral info:", error);
        res.status(500).json({ success: false, message: "Server error", error: error.message });
    }
};