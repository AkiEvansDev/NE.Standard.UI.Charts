using System;
using System.Collections.Generic;
using System.Globalization;
using NE.Standard.UI.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>What a row's value reads as, and the moments a time axis can name without the render failing.</summary>
public sealed class ChartValuesTests
{
    [Theory]
    [InlineData("NaN")]
    [InlineData("Infinity")]
    [InlineData("-Infinity")]
    [InlineData("1e999")]
    public void TextThatNamesNoFiniteNumberIsNoValue(string text)
    {
        Assert.False(ChartValues.TryToNumber(text, UIChartAxisKind.Linear, null, out _));
        Assert.False(ChartValues.TryToNumber(text, UIChartAxisKind.Time, null, out _));
    }

    [Fact]
    public void ANameIsFoundByItsPlaceAndANewOneJoinsTheNamesAndThePlaces()
    {
        List<string> names = ["Berlin", "Prague"];
        Dictionary<string, int> places = new() { ["Berlin"] = 0, ["Prague"] = 1 };

        Assert.True(ChartValues.TryToNumber("Prague", UIChartAxisKind.Category, names, places, out var known));
        Assert.True(ChartValues.TryToNumber("Vienna", UIChartAxisKind.Category, names, places, out var added));
        Assert.Equal(1, known);
        Assert.Equal(2, added);
        Assert.Equal(["Berlin", "Prague", "Vienna"], names);
        Assert.Equal(2, places["Vienna"]);
    }

    [Fact]
    public void OnlyATimeAxisReadsTextAsAMoment()
    {
        Assert.False(ChartValues.TryToNumber("2026-01-01", UIChartAxisKind.Linear, null, out _));
        Assert.True(ChartValues.TryToNumber("2026-01-01", UIChartAxisKind.Time, null, out var moment));
        Assert.Equal(ChartValues.FromDateTime(new DateTime(2026, 1, 1)), moment);
        Assert.True(ChartValues.TryToNumber("12.5", UIChartAxisKind.Linear, null, out var number));
        Assert.Equal(12.5, number);
    }

    [Fact]
    public void AMomentIsPlacedOnlyOnATimeAxisAsItsTextIs()
    {
        DateTime moment = new(2026, 1, 1);

        Assert.False(ChartValues.TryToNumber(moment, UIChartAxisKind.Linear, null, out _));
        Assert.False(ChartValues.TryToNumber(new DateTimeOffset(moment, TimeSpan.FromHours(3)), UIChartAxisKind.Logarithmic, null, out _));
        Assert.True(ChartValues.TryToNumber(moment, UIChartAxisKind.Time, null, out var number));
        Assert.Equal(ChartValues.FromDateTime(moment), number);
    }

    [Fact]
    public void ADayIsPlacedOnATimeAxisAtItsMidnightAndToldInTheWiresShape()
    {
        DateOnly day = new(2026, 9, 29);

        Assert.True(ChartValues.TryToNumber(day, UIChartAxisKind.Time, null, out var number));
        Assert.Equal(ChartValues.FromDateTime(new DateTime(2026, 9, 29)), number);
        Assert.False(ChartValues.TryToNumber(day, UIChartAxisKind.Linear, null, out _));
        Assert.Equal("2026-09-29", ChartValues.ToText(day));
        Assert.True(ChartValues.TryToNumber(ChartValues.ToText(day), UIChartAxisKind.Time, null, out var redrawn));
        Assert.Equal(number, redrawn);
    }

    [Fact]
    public void TheFirstDayOfTheCalendarReadsWhateverZoneTheServerSitsIn()
    {
        Assert.True(ChartValues.TryToNumber("0001-01-01T00:00:00.000", UIChartAxisKind.Time, null, out var number));
        Assert.Equal(ChartValues.FromDateTime(DateTime.MinValue), number);
    }

    [Fact]
    public void ANumberPastEitherEndOfTheCalendarReadsAsThatEnd()
    {
        Assert.Equal(DateTime.MinValue, ChartValues.ToDateTime(-1e20));
        Assert.Equal(new DateTime(9999, 12, 31, 23, 59, 59, 999), ChartValues.ToDateTime(1e20));
        Assert.Equal(DateTime.UnixEpoch, ChartValues.ToDateTime(double.NaN));
    }

    [Fact]
    public void AnUnsetMomentBesideTodaysDataMarksAnAxisEveryMarkOfWhichCanBeWritten()
    {
        UIChartAxis axis = UIChartAxis.Time();
        ChartScale scale = ChartRange.Resolve(axis, ChartValues.FromDateTime(default), ChartValues.FromDateTime(new DateTime(2026, 9, 25)), 0);

        Assert.True(scale.Min >= ChartValues.FromDateTime(DateTime.MinValue));

        foreach (var mark in ChartTicks.Build(axis.Kind, scale, axis.TickCount))
            _ = ChartValues.ToDateTime(mark).ToString("MMM yyyy", CultureInfo.InvariantCulture);

        ChartScale last = ChartRange.Resolve(axis, ChartValues.FromDateTime(DateTime.MaxValue), ChartValues.FromDateTime(DateTime.MaxValue), 0);

        Assert.True(last.Max <= ChartValues.FromDateTime(DateTime.MaxValue));
        Assert.True(last.Max > last.Min);
    }
}
