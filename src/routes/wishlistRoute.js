const express = require("express");
const router = express.Router();
const wishlistController = require("../controllers/wishlistController");
const authMiddleware = require("../middleware/authMiddleware");
const userOnly = require("../middleware/userMiddleware");

// Get logged-in user's wishlist
router.get(
    "/",
    authMiddleware,
    userOnly,
    wishlistController.getWishlist
);

// Toggle medicine in wishlist (Add/Remove)
router.post(
    "/toggle",
    authMiddleware,
    userOnly,
    wishlistController.toggleWishlistItem
);

// Add medicine to wishlist
router.post(
    "/add",
    authMiddleware,
    userOnly,
    wishlistController.addToWishlist
);

// Move all active in-stock wishlisted medicines to cart atomically
router.post(
    "/move-all-to-cart",
    authMiddleware,
    userOnly,
    wishlistController.moveAllMedicinesToCart
);

// Remove medicine from wishlist
router.delete(
    "/remove/:medicine_id",
    authMiddleware,
    userOnly,
    wishlistController.removeFromWishlist
);

// Clear entire wishlist
router.delete(
    "/clear",
    authMiddleware,
    userOnly,
    wishlistController.clearWishlist
);

// Toggle doctor in wishlist (Add/Remove)
router.post(
    "/doctor/toggle",
    authMiddleware,
    userOnly,
    wishlistController.toggleDoctorWishlistItem
);

// Remove doctor from wishlist
router.delete(
    "/doctor/remove/:doctor_id",
    authMiddleware,
    userOnly,
    wishlistController.removeDoctorFromWishlist
);

module.exports = router;
