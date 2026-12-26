using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using NE.Standard.UI.Charts;
using NE.Standard.UI.Web.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>
/// Holds the charts client's one name module, <c>chart-names.ts</c>, to what the server writes: the attributes, classes, custom
/// properties, kinds, events, operations and words to the renderers' constants, and every other client file to reading them from
/// the module rather than spelling one again.
/// </summary>
public sealed partial class ChartsNamesSyncTests
{
    [Fact]
    public void EveryChartAttributeIsSpelledOnBothSides()
    {
        HashSet<string> server = ServerConstants()
            .Where(static value => value.StartsWith("data-ui-chart", StringComparison.Ordinal) || value.StartsWith("data-ui-gauge", StringComparison.Ordinal))
            .ToHashSet(StringComparer.Ordinal);

        Assert.Equal(server.Order(StringComparer.Ordinal), ReadTable("ChartAttributes").Order(StringComparer.Ordinal));
    }

    [Fact]
    public void EveryChartClassTheClientDrawsIsOneTheServerWrites()
        => AssertWrittenByServer("ChartClasses", ServerConstants());

    [Fact]
    public void EveryCustomPropertyTheClientWritesIsOneTheServerWrites()
        => AssertWrittenByServer("ChartVariables", ServerConstants());

    [Fact]
    public void EveryNameTheClientAloneWritesIsStyled()
    {
        var stylesheet = File.ReadAllText(Path.Combine(ClientRoot(), "src", "styles", "ui-charts.less"));
        List<string> unstyled = [.. ReadTable("ClientNames").Where(name => !stylesheet.Contains("." + name, StringComparison.Ordinal))];

        Assert.True(unstyled.Count == 0, $"ClientNames in chart-names.ts names what ui-charts.less never styles: [{string.Join(", ", unstyled)}].");
    }

    [Fact]
    public void EveryKindIsSpelledOnBothSides()
    {
        IEnumerable<string> server = Fields(typeof(ChartComponentRendererBase))
            .Where(static field => field.IsFamily && field.Name.EndsWith("Kind", StringComparison.Ordinal))
            .Select(static field => (string)field.GetRawConstantValue()!);

        Assert.Equal(server.Order(StringComparer.Ordinal), ReadTable("ChartKinds").Order(StringComparer.Ordinal));
    }

    [Fact]
    public void EveryEventIsSpelledOnBothSides()
        => Assert.Equal(Constants(typeof(ChartEvents)).Order(StringComparer.Ordinal), ReadTable("ChartEvents").Order(StringComparer.Ordinal));

    [Fact]
    public void EveryOperationIsSpelledOnBothSides()
    {
        string[] server = [ChartComponentRendererBase.SinkKind, ChartComponentRendererBase.WindowValueKind, ChartComponentRendererBase.CanvasNameOperationKind, GaugeComponentRenderer.ValueOperationKind, ShareBarComponentRenderer.TotalOperationKind];

        Assert.Equal(server.Order(StringComparer.Ordinal), ReadTable("ChartOperations").Order(StringComparer.Ordinal));
    }

    [Fact]
    public void EveryWordIsSpelledOnBothSidesAndHasItsEnglish()
    {
        List<string> keys = [.. Constants(typeof(ChartsStrings))];
        ChartsStrings strings = new();

        Assert.Equal(keys.Order(StringComparer.Ordinal), ReadTable("ChartWords").Order(StringComparer.Ordinal));
        Assert.All(keys, key => Assert.True(strings.English.ContainsKey(key), $"ChartsStrings has no English for {key}."));
        Assert.DoesNotContain(keys, static key => key.EndsWith(".label", StringComparison.Ordinal));
    }

    [Fact]
    public void NoOtherClientFileSpellsAName()
    {
        List<string> spelled = [];

        foreach (var path in Directory.EnumerateFiles(Path.Combine(ClientRoot(), "src"), "*.ts"))
        {
            if (Path.GetFileName(path) == "chart-names.ts")
                continue;

            foreach (Match match in NameLiteralRegex().Matches(WithoutComments(File.ReadAllText(path))))
                spelled.Add($"{Path.GetFileName(path)}: {match.Groups["name"].Value}");
        }

        Assert.True(spelled.Count == 0, $"These names are spelled beside their use rather than read from chart-names.ts or the plugin surface's `names`: [{string.Join(", ", spelled)}].");
    }

    private static void AssertWrittenByServer(string table, IEnumerable<string> server)
    {
        HashSet<string> written = server.ToHashSet(StringComparer.Ordinal);
        List<string> unknown = [.. ReadTable(table).Where(name => !written.Contains(name))];

        Assert.True(unknown.Count == 0, $"{table} in chart-names.ts names what no server constant writes: [{string.Join(", ", unknown)}].");
    }

    /// <summary>Every string constant the renderers and the drawing helpers declare; the arc's helper is the package's own, read by name.</summary>
    private static IEnumerable<string> ServerConstants()
        => Constants(typeof(ChartComponentRendererBase), typeof(GaugeComponentRenderer), typeof(ChartsStrings).Assembly.GetType("NE.Standard.UI.Web.Charts.ChartSvg", throwOnError: true)!);

    /// <summary>The string constants the types declare, public or not: a renderer keeps its class names protected.</summary>
    private static IEnumerable<string> Constants(params Type[] types)
        => types.SelectMany(Fields).Select(static field => (string)field.GetRawConstantValue()!);

    private static IEnumerable<FieldInfo> Fields(Type type)
        => type
            .GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Static | BindingFlags.DeclaredOnly)
            .Where(static field => field.IsLiteral && field.FieldType == typeof(string));

    /// <summary>The values of one of the module's tables, <c>export const Name = { key: "value", … } as const;</c>.</summary>
    private static List<string> ReadTable(string table)
        => [.. ReadEntries(table).Values];

    private static Dictionary<string, string> ReadEntries(string table)
    {
        Match block = Regex.Match(File.ReadAllText(Path.Combine(ClientRoot(), "src", "chart-names.ts")), $@"export const {table} = \{{(?<body>[^}}]*)\}}");

        Assert.True(block.Success, $"chart-names.ts has no table {table}.");

        Dictionary<string, string> entries = EntryRegex().Matches(block.Groups["body"].Value).ToDictionary(static entry => entry.Groups["key"].Value, static entry => entry.Groups["value"].Value, StringComparer.Ordinal);

        Assert.NotEmpty(entries);

        return entries;
    }

    private static string ClientRoot()
        => Path.Combine(RepositoryPaths.Root(), "src", "NE.Standard.UI.Web.Charts", "Client");

    /// <summary>The source without its comment lines: a comment that names an attribute spells nothing the page reads.</summary>
    private static string WithoutComments(string source)
        => string.Join('\n', source.Split('\n').Where(static line => !line.TrimStart().StartsWith("//", StringComparison.Ordinal) && !line.TrimStart().StartsWith('*', StringComparison.Ordinal) && !line.TrimStart().StartsWith("/**", StringComparison.Ordinal)));

    [GeneratedRegex("(?<key>[A-Za-z]+): \"(?<value>[^\"]+)\"")]
    private static partial Regex EntryRegex();

    // Inside quotes, a template, a selector's brackets or after a class selector's dot: an attribute, a class or a custom property.
    [GeneratedRegex("[\"'`\\[.](?<name>data-ui-[a-z0-9-]+|ui-[a-z0-9_-]+|--ui-[a-z0-9-]+)")]
    private static partial Regex NameLiteralRegex();
}
