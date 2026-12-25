const express = require("express");
const router = express.Router();

const medicineController = require("../controllers/medicineController");

const authMiddleware = require("../middleware/authMiddleware");
const adminOnly = require("../middleware/adminMiddleware");
const upload = require("../middleware/uploadMiddleware");

const pharmacistOrAdmin = (req, res, next) => {
    if (req.user && (req.user.role === "pharmacist" || req.user.role === "admin")) {
        return next();
    }
    return res.status(403).json({
        success: false,
        message: "Access denied. Pharmacist or Admin privileges required."
    });
};

// Create medicine (Pharmacist Rubina or Admin)
router.post(
    "/create",
    authMiddleware,
    pharmacistOrAdmin,
    upload.single("medicine_image"),
    medicineController.createMedicine
);

// Get all medicines
router.get(
    "/",
    medicineController.getAllMedicines
);

// Get single medicine
router.get(
    "/:id",
    medicineController.getSingleMedicine
);

// Search medicines
router.get(
    "/search",
    medicineController.searchMedicines
);

// Filter medicines
router.get(
    "/filter",
    medicineController.filterMedicines
);

// Update medicine
router.put(
    "/:id",
    authMiddleware,
    pharmacistOrAdmin,
    medicineController.updateMedicine
);

// Update medicine stock
router.patch(
    "/:id/stock",
    authMiddleware,
    pharmacistOrAdmin,
    medicineController.updateMedicineStock
);

// Get low stock medicines
router.get(
    "/low-stock",
    authMiddleware,
    adminOnly,
    medicineController.getLowStockMedicines
);

// Get out of stock medicines
router.get(
    "/out-of-stock",
    authMiddleware,
    adminOnly,
    medicineController.getOutOfStockMedicines
);

// Get medicines expiring within next 30 days
router.get(
    "/expiring",
    authMiddleware,
    adminOnly,
    medicineController.getExpiringMedicines
);

// Deactivate medicine
router.patch(
    "/:id/deactivate",
    authMiddleware,
    adminOnly,
    medicineController.deactivateMedicine
);

// Activate medicine
router.patch(
    "/:id/activate",
    authMiddleware,
    adminOnly,
    medicineController.activateMedicine
);

module.exports = router;
