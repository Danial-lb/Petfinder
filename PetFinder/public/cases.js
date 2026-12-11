(() => {
    const catalog = document.querySelector("#catalog");
    const filterBar = document.querySelector(".filters");
    const filters = [...filterBar.querySelectorAll("button")];
    const rows = [...document.querySelectorAll("#cases-list li")];
    const count = document.querySelector("#count");
    const articles = [...document.querySelectorAll(".case-detail")];
    const skip = document.querySelector(".skip");
    let opener;
    let activeArticle;

    function renderRoute(moveFocus) {
        const match = location.hash.match(/^#case-0?([1-9])$/);
        const article = match ? document.getElementById("case-" + match[1]) : null;
        const wasReading = Boolean(activeArticle);

        catalog.hidden = Boolean(article);
        articles.forEach(item => { item.hidden = item !== article; });
        activeArticle = article;
        document.title = article
            ? article.querySelector("h1").textContent + " · Архив проектов"
            : "Кейсы проектов · Архив проектов";

        if (!moveFocus) return;
        if (article) {
            article.querySelector("h1").focus({preventScroll: true});
        } else if (wasReading && opener && !opener.closest("[hidden]")) {
            opener.focus({preventScroll: true});
            opener.scrollIntoView({block: "nearest"});
            return;
        } else {
            document.querySelector("#catalog-title").focus({preventScroll: true});
        }
        window.scrollTo(0, 0);
    }

    catalog.addEventListener("click", event => {
        const link = event.target.closest("a");
        if (link?.hash.startsWith("#case-")) opener = link;
    });
    skip.addEventListener("click", event => {
        event.preventDefault();
        (activeArticle || catalog).querySelector("h1").focus();
    });
    filterBar.addEventListener("click", event => {
        const filter = event.target.closest("button[data-group]");
        if (!filter) return;
        filters.forEach(button => button.setAttribute("aria-pressed", String(button === filter)));
        const group = filter.dataset.group;
        rows.forEach(row => { row.hidden = group !== "all" && row.dataset.topic !== group; });
        const visible = rows.filter(row => !row.hidden).length;
        const noun = visible === 1 ? "кейс" : visible >= 2 && visible <= 4 ? "кейса" : "кейсов";
        count.textContent = visible + " " + noun;
    });
    window.addEventListener("hashchange", () => renderRoute(true));
    filterBar.hidden = false;
    document.body.classList.add("enhanced");
    renderRoute(false);
})();
