//userController -> userRoute
//api endponts

const express = require("express");
const router = express.Router();

const {
    registerUser,
    loginUser,
    getSingleUser,
    getUserProfile,
    getAllUsers,
    getAllUsersWithPatients,
    updateUser,
    inactivateUser,
    blockUser,
    activateUser,
    sendOtp,
    verifyOtp,
    resetPassword,
    getUserAddresses,
    addUserAddress,
    updateUserAddress,
    deleteUserAddress,
    getMyReferralInfo
} = require("../controllers/userController");

const authMiddleware = require("../middleware/authMiddleware");
const userOnly = require("../middleware/userMiddleware");
const adminOnly = require("../middleware/adminMiddleware");
const upload = require("../middleware/uploadMiddleware");

const profileUploadMiddleware = (req, res, next) => {
    if (req.headers['content-type'] && req.headers['content-type'].includes('application/json')) {
        return next();
    }
    upload.single("profile_img")(req, res, (err) => {
        if (err) {
            return res.status(400).json({ message: err.message });
        }
        next();
    });
};

//register user
router.post("/register", registerUser);

// OTP routes
router.post("/send-otp", sendOtp);
router.post("/verify-otp", verifyOtp);
router.post("/reset-password", resetPassword);

//login user
router.post("/login", loginUser);

//get logged in users profile
router.get("/profile", authMiddleware, userOnly, getUserProfile);

//get all users
router.get("/all", authMiddleware, adminOnly, getAllUsers);

// get all users with their patients (admin)
router.get("/all-with-patients", authMiddleware, adminOnly, getAllUsersWithPatients);

//update a users profile
router.put("/update", authMiddleware, userOnly, profileUploadMiddleware, updateUser);

//inactivates the user profile by admin(soft delete)
router.put("/inactivate/:id", authMiddleware, adminOnly, inactivateUser);

//blocks user profile by admin(restricted by admin)
router.put("/block/:id", authMiddleware, adminOnly, blockUser);

//reactivates user profile by admin after inactivating/blocking
router.put("/activate/:id", authMiddleware, adminOnly, activateUser);

// Addresses endpoints
router.get("/addresses", authMiddleware, userOnly, getUserAddresses);
router.post("/addresses", authMiddleware, userOnly, addUserAddress);
router.put("/addresses/:addressId", authMiddleware, userOnly, updateUserAddress);
router.delete("/addresses/:addressId", authMiddleware, userOnly, deleteUserAddress);

// Referral details endpoint
router.get("/referral", authMiddleware, userOnly, getMyReferralInfo);

//get single user(admin fetches this)
router.get("/:id", authMiddleware, adminOnly, getSingleUser);

module.exports = router;