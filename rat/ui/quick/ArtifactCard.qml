import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Rectangle {
    id: cardRoot
    property var cardData: ({})
    readonly property string visualType: cardData ? (cardData.visual_type || "") : ""

    Accessible.role: Accessible.Grouping
    Accessible.name: {
        if (visualType === "timetable") return "Lịch học và thời khóa biểu"
        if (visualType === "web_preview") return "Xem trước trang web: " + (cardData ? (cardData.title || "") : "")
        return "Thẻ thông tin trực quan"
    }
    Accessible.description: cardData ? (cardData.summary || cardData.interpretation || cardData.description || "") : ""

    visible: visualType !== ""
    implicitHeight: contentCol.implicitHeight + 24
    radius: 12
    color: desk.utilitySurface
    border.width: 1
    border.color: desk.edge

    ColumnLayout {
        id: contentCol
        anchors.fill: parent
        anchors.margins: 14
        spacing: 12

        // --- EXTERNAL PLUGIN ARTIFACT CARDS (loaded dynamically by visual_type) ---
        Loader {
            id: pluginArtifactCardLoader
            readonly property string pluginQmlUrl: (desk && desk.liveSnapshot && desk.liveSnapshot.pluginArtifactCards)
                ? (desk.liveSnapshot.pluginArtifactCards[cardRoot.visualType] || "")
                : ""
            active: pluginQmlUrl !== ""
            visible: active
            source: pluginQmlUrl
            Layout.fillWidth: true
            onLoaded: {
                if (item) {
                    if (item.hasOwnProperty("host")) item.host = desk
                    if (item.hasOwnProperty("cardData")) item.cardData = Qt.binding(function() { return cardRoot.cardData })
                }
            }
        }

        // --- 3. THỜI KHÓA BIỂU (TIMETABLE) ---
        ColumnLayout {
            visible: cardRoot.visualType === "timetable"
            Layout.fillWidth: true
            spacing: 10

            // Header Tag
            RowLayout {
                spacing: 8
                Badge {
                    text: "📅 THỜI KHÓA BIỂU"
                    textColor: desk.accent
                    fontWeight: Font.DemiBold
                    color: Qt.rgba(desk.accent.r, desk.accent.g, desk.accent.b, 0.15)
                }
                Label {
                    text: cardRoot.cardData ? (cardRoot.cardData.day || "Hôm nay") : ""
                    font.pixelSize: 12
                    font.weight: Font.Medium
                    color: desk.ink
                }
                Item { Layout.fillWidth: true }
                Label {
                    text: cardRoot.cardData && cardRoot.cardData.sessions ? (cardRoot.cardData.sessions.length + " môn học") : ""
                    font.pixelSize: 12
                    color: desk.muted
                }
            }

            // Sessions List
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6

                Repeater {
                    model: cardRoot.cardData && cardRoot.cardData.sessions ? cardRoot.cardData.sessions : []
                    Rectangle {
                        Layout.fillWidth: true
                        implicitHeight: 46
                        radius: 8
                        color: desk.inputColor
                        border.width: 1
                        border.color: desk.edge

                        RowLayout {
                            anchors.fill: parent
                            anchors.leftMargin: 10
                            anchors.rightMargin: 10
                            spacing: 10

                            // Time Badge
                            Badge {
                                text: modelData.time || ""
                                textColor: desk.accentText
                                fontWeight: Font.DemiBold
                                color: desk.accent
                            }

                            // Room Badge
                            Badge {
                                text: modelData.room ? ("Phòng " + modelData.room) : "Chưa rõ phòng"
                                textColor: desk.ink
                            }

                            // Course Name & Instructor
                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 1
                                Label {
                                    text: modelData.course_name || ""
                                    font.pixelSize: 12
                                    font.weight: Font.Medium
                                    color: desk.ink
                                    elide: Text.ElideRight
                                    Layout.fillWidth: true
                                }
                                Label {
                                    text: modelData.instructor ? ("GV: " + modelData.instructor) : ""
                                    font.pixelSize: 11
                                    color: desk.muted
                                    visible: Boolean(modelData.instructor)
                                }
                            }
                        }
                    }
                }

                Label {
                    visible: cardRoot.cardData && (!cardRoot.cardData.sessions || cardRoot.cardData.sessions.length === 0)
                    text: "🎉 Không có tiết học nào trong ngày này. Bạn được nghỉ!"
                    font.pixelSize: 12
                    color: desk.muted
                    Layout.alignment: Qt.AlignHCenter
                }
            }
        }

        // --- 4. WEB READER SUMMARY ---
        ColumnLayout {
            visible: cardRoot.visualType === "web"
            Layout.fillWidth: true
            spacing: 8

            // Header Tag
            RowLayout {
                spacing: 8
                Badge {
                    text: "🌐 TRANG WEB"
                    textColor: desk.accent
                    fontWeight: Font.DemiBold
                    color: Qt.rgba(desk.accent.r, desk.accent.g, desk.accent.b, 0.15)
                }
                Rectangle {
                    visible: Boolean(cardRoot.cardData && cardRoot.cardData.domain)
                    radius: 4
                    color: desk.selectedSurface
                    border.width: 1
                    border.color: desk.selectedEdge
                    implicitWidth: domLbl.implicitWidth + 8
                    implicitHeight: 20
                    Label {
                        id: domLbl
                        anchors.centerIn: parent
                        text: cardRoot.cardData ? (cardRoot.cardData.domain || "") : ""
                        font.pixelSize: 11
                        color: desk.accent
                    }
                }
                Item { Layout.fillWidth: true }
                QuietButton {
                    text: "Mở web"
                    plain: true
                    font.pixelSize: 12
                    visible: Boolean(cardRoot.cardData && cardRoot.cardData.url)
                    onClicked: {
                        if (cardRoot.cardData && cardRoot.cardData.url) {
                            Qt.openUrlExternally(cardRoot.cardData.url)
                        }
                    }
                }
            }

            // Title
            Label {
                text: cardRoot.cardData ? (cardRoot.cardData.title || "") : ""
                font.pixelSize: 14
                font.weight: Font.DemiBold
                color: desk.ink
                wrapMode: Text.Wrap
                Layout.fillWidth: true
            }

            // Bullets
            ColumnLayout {
                Layout.fillWidth: true
                spacing: 5
                Repeater {
                    model: cardRoot.cardData && cardRoot.cardData.bullets ? cardRoot.cardData.bullets : []
                    RowLayout {
                        Layout.fillWidth: true
                        spacing: 8
                        Label {
                            text: "•"
                            font.pixelSize: 14
                            color: desk.accent
                            Layout.alignment: Qt.AlignTop
                        }
                        Label {
                            text: modelData
                            font.pixelSize: 12
                            color: desk.ink
                            wrapMode: Text.Wrap
                            Layout.fillWidth: true
                        }
                    }
                }
            }
        }

        // --- 5. BẢNG DỮ LIỆU / DASHBOARD (TABLE) ---
        ColumnLayout {
            visible: cardRoot.visualType === "table"
            Layout.fillWidth: true
            spacing: 10

            RowLayout {
                spacing: 8
                Badge {
                    text: "📊 BẢNG TỔNG HỢP"
                    textColor: desk.accent
                    fontWeight: Font.DemiBold
                    color: Qt.rgba(desk.accent.r, desk.accent.g, desk.accent.b, 0.15)
                }
                Label {
                    text: cardRoot.cardData ? (cardRoot.cardData.title || "") : ""
                    font.pixelSize: 13
                    font.weight: Font.DemiBold
                    color: desk.ink
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                }
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 6

                Repeater {
                    model: cardRoot.cardData && cardRoot.cardData.rows ? cardRoot.cardData.rows : []
                    delegate: Rectangle {
                        id: tableRowCard
                        required property var modelData
                        readonly property var headersList: cardRoot.cardData && cardRoot.cardData.headers ? cardRoot.cardData.headers : []
                        readonly property var cellItems: {
                            const r = modelData
                            const hl = headersList || []
                            const hlLen = (typeof hl.length === "number") ? hl.length : 0
                            if (r && typeof r !== "string" && typeof r.length === "number") {
                                const out = []
                                for (let idx = 0; idx < r.length; idx++) {
                                    const h = idx < hlLen ? hl[idx] : ""
                                    const lbl = (typeof h === "object" && h !== null) ? (h.label || h.key || "") : String(h || "")
                                    const val = r[idx]
                                    out.push({ "label": lbl, "value": String(val === null || val === undefined ? "" : val) })
                                }
                                return out
                            }
                            if (r && typeof r === "object") {
                                if (hlLen > 0) {
                                    const out = []
                                    for (let i = 0; i < hlLen; i++) {
                                        const h = hl[i]
                                        const k = (typeof h === "object" && h !== null) ? (h.key || h.label || "") : String(h || "")
                                        const lbl = (typeof h === "object" && h !== null) ? (h.label || k) : String(h || "")
                                        const v = r[k]
                                        out.push({ "label": lbl, "value": String(v === null || v === undefined ? "" : v) })
                                    }
                                    return out
                                }
                                return Object.keys(r).map(function(k) {
                                    const v = r[k]
                                    return { "label": String(k), "value": String(v === null || v === undefined ? "" : v) }
                                })
                            }
                            return [{ "label": "", "value": String(r || "") }]
                        }

                        Layout.fillWidth: true
                        implicitHeight: rowFlow.implicitHeight + 16
                        radius: 8
                        color: desk.inputColor
                        border.width: 1
                        border.color: desk.edge

                        RowLayout {
                            id: rowFlow
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.top: parent.top
                            anchors.margins: 8
                            spacing: 12

                            Repeater {
                                model: tableRowCard.cellItems
                                delegate: ColumnLayout {
                                    required property var modelData
                                    Layout.fillWidth: true
                                    Layout.preferredWidth: 1
                                    Layout.alignment: Qt.AlignTop
                                    spacing: 2
                                    Label {
                                        visible: Boolean(modelData.label)
                                        text: modelData.label || ""
                                        font.pixelSize: 10
                                        font.weight: Font.Medium
                                        color: desk.muted
                                        wrapMode: Text.Wrap
                                        Layout.fillWidth: true
                                    }
                                    Label {
                                        text: modelData.value || ""
                                        font.pixelSize: 12
                                        font.weight: Font.Medium
                                        color: desk.ink
                                        wrapMode: Text.Wrap
                                        Layout.fillWidth: true
                                    }
                                }
                            }
                        }
                    }
                }
            }

            Label {
                visible: Boolean(cardRoot.cardData && cardRoot.cardData.summary)
                text: cardRoot.cardData ? (cardRoot.cardData.summary || "") : ""
                font.pixelSize: 12
                color: desk.muted
                wrapMode: Text.Wrap
                Layout.fillWidth: true
            }
        }

        // --- TẢI MÁY (LOAD): what is using CPU and memory, heaviest first ---
        ColumnLayout {
            id: loadSection
            objectName: "loadSection"
            visible: cardRoot.visualType === "load"
            Layout.fillWidth: true
            spacing: 10

            RowLayout {
                spacing: 8
                Badge {
                    text: "TẢI MÁY"
                    textColor: cardRoot.cardData && cardRoot.cardData.overloaded ? desk.warningInk : desk.accent
                    fontWeight: Font.DemiBold
                }
                Label {
                    text: cardRoot.cardData ? (cardRoot.cardData.headline || "") : ""
                    font.pixelSize: desk.textLarge
                    font.weight: Font.DemiBold
                    color: desk.ink
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                }
            }

            Repeater {
                model: cardRoot.visualType === "load" && cardRoot.cardData && cardRoot.cardData.rows ? cardRoot.cardData.rows : []
                delegate: Rectangle {
                    id: loadRow
                    required property var modelData
                    readonly property bool heavy: modelData.load === "heavy"
                    readonly property color barColor: heavy ? desk.warningInk : desk.accent
                    Layout.fillWidth: true
                    implicitHeight: loadCol.implicitHeight + 16
                    radius: desk.radiusMedium
                    color: heavy ? Qt.rgba(desk.warningInk.r, desk.warningInk.g, desk.warningInk.b, 0.08) : desk.inputColor
                    border.width: 1
                    border.color: heavy ? Qt.rgba(desk.warningInk.r, desk.warningInk.g, desk.warningInk.b, 0.45) : desk.edge
                    Accessible.role: Accessible.ListItem
                    Accessible.name: modelData.title + ", " + modelData.cpu_text + ", " + modelData.mem_text

                    ColumnLayout {
                        id: loadCol
                        anchors.left: parent.left
                        anchors.right: parent.right
                        anchors.top: parent.top
                        anchors.margins: 8
                        spacing: 6

                        RowLayout {
                            spacing: 8
                            Layout.fillWidth: true
                            Label {
                                text: modelData.title
                                font.pixelSize: desk.textBody
                                font.weight: Font.DemiBold
                                color: desk.ink
                                elide: Text.ElideRight
                                Layout.fillWidth: true
                            }
                            Badge {
                                visible: loadRow.heavy
                                text: "Nặng"
                                textColor: desk.warningInk
                                fontWeight: Font.DemiBold
                                color: "transparent"
                                border.color: Qt.rgba(desk.warningInk.r, desk.warningInk.g, desk.warningInk.b, 0.6)
                            }
                            Badge {
                                text: modelData.category_label
                                textColor: desk.muted
                            }
                        }

                        Rectangle {
                            Layout.fillWidth: true
                            implicitHeight: 6
                            radius: 3
                            color: desk.backingColor
                            Rectangle {
                                width: Math.max(parent.radius * 2, parent.width * loadRow.modelData.frac)
                                height: parent.height
                                radius: parent.radius
                                color: loadRow.barColor
                                Behavior on width {
                                    enabled: !desk.reduceMotion
                                    NumberAnimation { duration: 220; easing.type: Easing.OutCubic }
                                }
                            }
                        }

                        RowLayout {
                            spacing: 12
                            Layout.fillWidth: true
                            Label {
                                text: modelData.cpu_text + "  ·  " + modelData.mem_text
                                font.pixelSize: desk.textSmall
                                font.weight: Font.Medium
                                color: desk.ink
                            }
                            Label {
                                text: modelData.subtitle
                                font.pixelSize: desk.textSmall
                                color: desk.muted
                                elide: Text.ElideRight
                                Layout.fillWidth: true
                                horizontalAlignment: Text.AlignRight
                            }
                        }
                    }
                }
            }

            Label {
                visible: Boolean(cardRoot.cardData && cardRoot.cardData.summary)
                text: cardRoot.cardData ? (cardRoot.cardData.summary || "") : ""
                font.pixelSize: desk.textCaption
                color: desk.muted
                wrapMode: Text.Wrap
                Layout.fillWidth: true
            }
        }

        // --- 6. TRẮC NGHIỆM ÔN TẬP (QUIZ) ---
        ColumnLayout {
            id: quizSection
            visible: cardRoot.visualType === "quiz"
            Layout.fillWidth: true
            spacing: 10
            property var selectedAnswers: ({})
            // Marked wrong in this view; questionData.flagged keeps it once the card is rebuilt.
            property var flaggedQuestions: ({})
            function isFlagged(i) {
                const qs = (cardRoot.cardData && cardRoot.cardData.questions) ? cardRoot.cardData.questions : []
                return Boolean(quizSection.flaggedQuestions[i] || (qs[i] && qs[i].flagged))
            }
            // A question the user marked wrong does not count toward the score.
            readonly property int answeredCount: {
                const ans = quizSection.selectedAnswers || ({})
                return Object.keys(ans).filter(k => !quizSection.isFlagged(Number(k))).length
            }
            readonly property int correctCount: {
                const qs = (cardRoot.cardData && cardRoot.cardData.questions) ? cardRoot.cardData.questions : []
                const ans = quizSection.selectedAnswers || ({})
                let hits = 0
                for (let i = 0; i < qs.length; i++) {
                    if (typeof ans[i] === "number" && qs[i] && ans[i] === qs[i].correct_index && !quizSection.isFlagged(i)) {
                        hits++
                    }
                }
                return hits
            }

            Connections {
                target: cardRoot
                function onCardDataChanged() {
                    quizSection.selectedAnswers = ({})
                    quizSection.flaggedQuestions = ({})
                }
            }

            RowLayout {
                spacing: 8
                Badge {
                    text: "📝 TRẮC NGHIỆM ÔN TẬP"
                    textColor: desk.accent
                    fontWeight: Font.DemiBold
                    color: Qt.rgba(desk.accent.r, desk.accent.g, desk.accent.b, 0.15)
                }
                Label {
                    text: cardRoot.cardData ? (cardRoot.cardData.title || "") : ""
                    font.pixelSize: 13
                    font.weight: Font.DemiBold
                    color: desk.ink
                    elide: Text.ElideRight
                    Layout.fillWidth: true
                }
                Badge {
                    visible: quizSection.answeredCount > 0
                    text: "Đúng " + quizSection.correctCount + "/" + quizSection.answeredCount
                    textColor: desk.accent
                    fontWeight: Font.DemiBold
                }
                QuietButton {
                    objectName: "resetQuizButton"
                    // Any chosen answer, flagged or not: the score leaves flagged ones out, "Làm lại" does not.
                    visible: Object.keys(quizSection.selectedAnswers || ({})).length > 0
                    text: "Làm lại"
                    plain: true
                    font.pixelSize: 12
                    onClicked: quizSection.selectedAnswers = ({})
                }
            }

            Label {
                objectName: "quizInstruction"
                visible: text.length > 0
                text: cardRoot.cardData ? (cardRoot.cardData.instruction || "") : ""
                font.pixelSize: 12
                color: desk.muted
                wrapMode: Text.Wrap
                Layout.fillWidth: true
            }

            ColumnLayout {
                Layout.fillWidth: true
                spacing: 8

                Repeater {
                    model: cardRoot.cardData && cardRoot.cardData.questions ? cardRoot.cardData.questions : []
                    delegate: Rectangle {
                        id: quizQuestionCard
                        required property var modelData
                        required property int index
                        readonly property var questionData: modelData || ({})
                        readonly property int selectedIndex: (quizSection.selectedAnswers && typeof quizSection.selectedAnswers[quizQuestionCard.index] === "number")
                            ? quizSection.selectedAnswers[quizQuestionCard.index]
                            : -1
                        readonly property int correctIndex: typeof questionData.correct_index === "number" ? questionData.correct_index : -1
                        readonly property bool flagged: quizSection.flaggedQuestions[index] === true || questionData.flagged === true

                        Layout.fillWidth: true
                        implicitHeight: quizQuestionCol.implicitHeight + 18
                        opacity: flagged ? 0.6 : 1.0
                        radius: 8
                        color: desk.inputColor
                        border.width: 1
                        border.color: desk.edge

                        ColumnLayout {
                            id: quizQuestionCol
                            anchors.left: parent.left
                            anchors.right: parent.right
                            anchors.top: parent.top
                            anchors.margins: 9
                            spacing: 6

                            Label {
                                text: (quizQuestionCard.index + 1) + ". " + (quizQuestionCard.questionData.question || "")
                                font.pixelSize: 13
                                font.weight: Font.Medium
                                color: desk.ink
                                wrapMode: Text.Wrap
                                Layout.fillWidth: true
                            }

                            ColumnLayout {
                                Layout.fillWidth: true
                                spacing: 4

                                Repeater {
                                    model: quizQuestionCard.questionData.options || []
                                    delegate: Rectangle {
                                        id: optionBtn
                                        objectName: "quizOption_" + quizQuestionCard.index + "_" + optionBtn.index
                                        required property var modelData
                                        required property int index
                                        readonly property bool isChosen: quizQuestionCard.selectedIndex === index
                                        readonly property bool isAnswered: quizQuestionCard.selectedIndex >= 0
                                        readonly property bool isCorrect: quizQuestionCard.correctIndex === index

                                        Layout.fillWidth: true
                                        implicitHeight: optLabel.implicitHeight + 12
                                        radius: 6
                                        color: {
                                            if (isAnswered && isCorrect) return desk.selectedSurface
                                            if (isAnswered && isChosen && !isCorrect) return Qt.rgba(desk.warningInk.r, desk.warningInk.g, desk.warningInk.b, 0.14)
                                            return desk.utilitySurface
                                        }
                                        border.width: 1
                                        border.color: {
                                            if (isAnswered && isCorrect) return desk.accent
                                            if (isAnswered && isChosen && !isCorrect) return desk.warningInk
                                            return desk.edge
                                        }

                                        Label {
                                            id: optLabel
                                            anchors.fill: parent
                                            anchors.leftMargin: 10
                                            anchors.rightMargin: 10
                                            anchors.topMargin: 6
                                            anchors.bottomMargin: 6
                                            text: String(optionBtn.modelData || "")
                                            font.pixelSize: 12
                                            font.weight: (optionBtn.isAnswered && (optionBtn.isCorrect || optionBtn.isChosen)) ? Font.DemiBold : Font.Normal
                                            color: {
                                                if (optionBtn.isAnswered && optionBtn.isCorrect) return desk.accent
                                                if (optionBtn.isAnswered && optionBtn.isChosen && !optionBtn.isCorrect) return desk.warningInk
                                                return desk.ink
                                            }
                                            wrapMode: Text.Wrap
                                        }

                                        MouseArea {
                                            anchors.fill: parent
                                            cursorShape: Qt.PointingHandCursor
                                            onClicked: {
                                                var next = Object.assign({}, quizSection.selectedAnswers || ({}))
                                                next[quizQuestionCard.index] = optionBtn.index
                                                quizSection.selectedAnswers = next
                                            }
                                        }
                                    }
                                }
                            }

                            Label {
                                objectName: "quizQuoteLabel_" + quizQuestionCard.index
                                visible: quizQuestionCard.selectedIndex >= 0 && Boolean(quizQuestionCard.questionData.quote)
                                Layout.fillWidth: true
                                wrapMode: Text.Wrap
                                font.pixelSize: 11
                                color: (quizQuestionCard.selectedIndex === quizQuestionCard.correctIndex) ? desk.accent : desk.warningInk
                                text: {
                                    const verdict = (quizQuestionCard.selectedIndex === quizQuestionCard.correctIndex) ? "✓ Chính xác!" : "✗ Chưa đúng."
                                    const pg = quizQuestionCard.questionData.source_page
                                    const pgText = (pg && pg > 0) ? (" (Trang " + pg + ")") : ""
                                    return verdict + " Trích nguồn" + pgText + ": " + (quizQuestionCard.questionData.quote || "")
                                }
                            }

                            // Shown once answered: with the key and the quote in view, the user can tell a bad question.
                            QuietButton {
                                objectName: "quizFlag_" + quizQuestionCard.index
                                visible: quizQuestionCard.selectedIndex >= 0 && !quizQuestionCard.flagged
                                text: "Câu này sai"
                                plain: true
                                font.pixelSize: 11
                                Accessible.description: "Đánh dấu câu hỏi này sai; Chuột sẽ bỏ nó khỏi ghi chú"
                                onClicked: {
                                    if (desk.liveController && desk.liveController.flagQuizQuestion(quizQuestionCard.index)) {
                                        var next = Object.assign({}, quizSection.flaggedQuestions)
                                        next[quizQuestionCard.index] = true
                                        quizSection.flaggedQuestions = next
                                    }
                                }
                            }

                            Label {
                                objectName: "quizFlagged_" + quizQuestionCard.index
                                visible: quizQuestionCard.flagged
                                text: "Đã đánh dấu câu này sai. Chuột không tính nó vào điểm và sẽ bỏ nó khỏi ghi chú."
                                font.pixelSize: 11
                                color: desk.muted
                                wrapMode: Text.Wrap
                                Layout.fillWidth: true
                            }
                        }
                    }
                }
            }
        }
    }
}
