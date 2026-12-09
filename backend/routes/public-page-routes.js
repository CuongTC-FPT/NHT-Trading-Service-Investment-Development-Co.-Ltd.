const path = require("path");
const express = require("express");

const HTML_ROOT = path.join(__dirname, "..", "..", "HTML");
const PUBLIC_PAGES = [
  ["/", "weekly", "1.0"],
  ["/dich-vu", "monthly", "0.9"],
  ["/ke-toan-thue-doanh-nghiep", "monthly", "0.8"],
  ["/ke-toan-ho-kinh-doanh", "monthly", "0.8"],
  ["/thanh-lap-cong-ty", "monthly", "0.8"],
  ["/thay-doi-thong-tin-doanh-nghiep", "monthly", "0.8"],
  ["/giai-the-doanh-nghiep", "monthly", "0.8"],
  ["/mo-ma-so-thue", "monthly", "0.8"],
  ["/mo-cuong-che-hoa-don", "monthly", "0.8"],
  ["/dich-vu-chu-ky-so-va-dich-vu-khac", "monthly", "0.8"],
  ["/soat-xet-bao-cao-tai-chinh", "monthly", "0.8"],
  ["/bang-gia", "monthly", "0.9"],
  ["/thong-tu-phap-luat", "weekly", "0.8"],
  ["/ve-chung-toi", "monthly", "0.7"],
  ["/lien-he", "monthly", "0.8"],
  ["/dieu-khoan", "yearly", "0.4"],
];

function createPublicPageRoutes(publicBaseUrl) {
  const router = express.Router({ caseSensitive: true, strict: true });

  for (const [url] of PUBLIC_PAGES) {
    const filename = url === "/" ? "index.html" : `${url.slice(1)}.html`;
    const aliases = url === "/" ? ["/index", "/index.html"] : [`${url}.html`, `${url}/`];
    router.get(aliases, (req, res) => {
      const queryIndex = req.originalUrl.indexOf("?");
      const query = queryIndex < 0 ? "" : req.originalUrl.slice(queryIndex);
      res.redirect(301, `${url}${query}`);
    });
    router.get(url, (req, res) => {
      res.set("Link", `<${publicBaseUrl(req)}${url}>; rel="canonical"`);
      res.sendFile(filename, { root: HTML_ROOT, dotfiles: "deny", maxAge: 0 });
    });
  }

  return router;
}

module.exports = { PUBLIC_PAGES, createPublicPageRoutes };
