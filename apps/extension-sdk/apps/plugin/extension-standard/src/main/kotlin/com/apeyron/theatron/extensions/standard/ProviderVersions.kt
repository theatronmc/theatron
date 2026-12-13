package com.apeyron.theatron.extensions.standard

/**
 * Provider plugin version ranges as manifests declare them: `<min>..` (open-ended), `<min>..<<max>`
 * (max exclusive) or `<min>..<=<max>` (max inclusive), over dotted numeric versions of one to four
 * components. Missing components count as zero.
 */
object ProviderVersions {
    private val leadingNumbers = Regex("^[0-9]+(\\.[0-9]+)*")
    private val component = Regex("0|[1-9][0-9]{0,8}")

    /**
     * Whether a plugin's reported [version] lies in [range]. Only the version's leading dotted numeric
     * part counts (`5.4.102-SNAPSHOT` is `5.4.102`). A version without one, or whose leading part is not
     * canonical (a component with a leading zero such as `05.1`, over nine digits, or more than four
     * components), lies in no range.
     */
    @JvmStatic fun contains(range: String, version: String): Boolean {
        val leading = leadingNumbers.find(version)?.value?.split('.') ?: return false
        if (leading.size > 4 || leading.any { !component.matches(it) }) return false
        val found = leading.map(String::toInt)
        val (min, max) = bounds(range)
        return compare(found, min) >= 0 && withinMax(found, max)
    }

    internal fun admitsSomeVersion(range: String): Boolean {
        val (min, max) = bounds(range)
        return withinMax(min, max)
    }

    private fun withinMax(version: List<Int>, max: String?): Boolean = when {
        max == null -> true
        max.startsWith("<=") -> compare(version, parts(max.substring(2))) <= 0
        else -> compare(version, parts(max.substring(1))) < 0
    }

    private fun bounds(range: String): Pair<List<Int>, String?> {
        val separator = range.indexOf("..")
        require(separator > 0) { "Not a provider version range: $range" }
        return parts(range.substring(0, separator)) to range.substring(separator + 2).ifEmpty { null }
    }

    private fun parts(version: String) = version.split('.').map(String::toInt)

    private fun compare(left: List<Int>, right: List<Int>): Int {
        for (i in 0 until 4) {
            val difference = left.getOrElse(i) { 0 }.compareTo(right.getOrElse(i) { 0 })
            if (difference != 0) return difference
        }
        return 0
    }
}
