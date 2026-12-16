using NE.Standard.UI.Charts;
using Xunit;

namespace NE.Test.Standard.UI.Charts;

/// <summary>A category as the browser is told it: a number as the page writes it, so the redraw finds the place the render gave it.</summary>
public sealed class ChartValuesTextTests
{
    [Fact]
    public void ADecimalCategoryIsWrittenAsThePageWritesIt()
    {
        Assert.Equal("1.5", ChartValues.ToText(1.50m));
        Assert.Equal("2", ChartValues.ToText(2.00m));
    }

    [Fact]
    public void NoCategoryIsWrittenEmpty()
        => Assert.Equal(string.Empty, ChartValues.ToText(null));
}
