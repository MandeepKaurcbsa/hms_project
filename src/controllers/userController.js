//userModel -> userController
//The logic area

const User = require("../models/userModel");
const OTP = require("../models/otpModel");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const nodemailer = require("nodemailer");
const cloudinary = require("../config/cloudinary");
const { getUserCouponEligibility } = require("../services/couponService");

//register user
exports.registerUser = async (req, res) => {

    try {

        const { first_name, last_name, email, password, phone, profile_img, address, status, is_verified } = req.body;

        //check existing user
        const userExists = await User.findOne({ email });

        if (userExists) {
            return res.status(400).json({
                message: "User already Exists"
            });
        }

        //hash password
        const hashPassword = await bcrypt.hash(password, 10);

        //create user
        const user = await User.create({
            first_name,
            last_name,
            email,
            password: hashPassword,
            phone,
            profile_img,
            address,
            status,
            is_verified
        });

        res.status(201).json({
            message: "User Created Successfully",
            _id: user._id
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
        const { email, password } = req.body;

        //check if user is there or not
        const user = await User.findOne({ email });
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
                email: user.email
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
                new: true,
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
            { new: true }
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
            { new: true }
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
            { new: true }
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

        if (!email) {
            return res.status(400).json({ message: "Email is required" });
        }

        // Generate a 6 digit OTP
        const otp = Math.floor(100000 + Math.random() * 900000).toString();

        // Save OTP to database
        await OTP.create({
            email,
            otp
        });

        // Setup Nodemailer transport
        const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: process.env.SMTP_PORT,
            secure: false, // true for 465, false for other ports
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS
            }
        });

        // Send Email
        await transporter.sendMail({
            from: `MediPulse <${process.env.SMTP_FROM_EMAIL}>`,
            to: email,
            subject: "Your MediPulse Verification Code",
            text: `Your verification code is: ${otp}. It will expire in 5 minutes.`,
            html: `
<div style="font-family: 'Inter', Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 12px; overflow: hidden; box-shadow: 0 4px 15px rgba(0,0,0,0.05); border: 1px solid #e2e8f0;">
    <div style="background-color: #14b8a6; padding: 30px; text-align: center;">
        <h1 style="color: #ffffff; margin: 0; font-size: 24px; letter-spacing: -0.5px;">MediPulse</h1>
    </div>
    <div style="padding: 40px 30px; color: #1a202c;">
        <h2 style="margin-top: 0; color: #1a202c; font-size: 20px;">Verify your email address</h2>
        <p style="font-size: 16px; color: #4a5568; line-height: 1.6;">Hello,</p>
        <p style="font-size: 16px; color: #4a5568; line-height: 1.6;">Thank you for registering with MediPulse. Please use the verification code below to complete your sign-up process:</p>
        
        <div style="background-color: #f0fdfa; border: 2px dashed #14b8a6; border-radius: 8px; padding: 20px; text-align: center; margin: 30px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 4px; color: #14b8a6;">${otp}</span>
        </div>
        
        <p style="font-size: 14px; color: #718096; margin-bottom: 0;">This code will expire in <strong>5 minutes</strong>. If you did not request this code, please ignore this email.</p>
    </div>
    <div style="background-color: #f8fafc; padding: 20px; text-align: center; border-top: 1px solid #e2e8f0;">
        <p style="margin: 0; font-size: 12px; color: #a0aec0;">&copy; ${new Date().getFullYear()} MediPulse Healthcare Systems. All rights reserved.</p>
    </div>
</div>
            `
        });

        res.status(200).json({ message: "OTP sent successfully" });
    } catch (error) {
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

        if (!email || !otp) {
            return res.status(400).json({ message: "Email and OTP are required" });
        }

        // Find the most recent OTP for this email
        const otpRecord = await OTP.findOne({ email }).sort({ createdAt: -1 });

        if (!otpRecord) {
            return res.status(400).json({ message: "OTP not found or has expired" });
        }

        if (otpRecord.otp !== otp) {
            return res.status(400).json({ message: "Invalid OTP" });
        }

        // Delete the OTP after successful verification so it can't be reused
        await OTP.deleteOne({ _id: otpRecord._id });

        // Mark user email as verified
        await User.findOneAndUpdate({ email }, { is_verified: true });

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

        if (!email || !otp || !newPassword) {
            return res.status(400).json({ message: "Email, OTP, and new password are required" });
        }

        // Verify the OTP
        const otpRecord = await OTP.findOne({ email }).sort({ createdAt: -1 });

        if (!otpRecord) {
            return res.status(400).json({ message: "OTP not found or has expired" });
        }

        if (otpRecord.otp !== otp) {
            return res.status(400).json({ message: "Invalid OTP" });
        }

        // Find user
        const user = await User.findOne({ email });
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